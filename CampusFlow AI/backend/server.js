import "dotenv/config";
import bcrypt from "bcryptjs";
import cors from "cors";
import crypto from "node:crypto";
import express from "express";
import helmet from "helmet";
import jwt from "jsonwebtoken";
import mammoth from "mammoth";
import mongoose from "mongoose";
import multer from "multer";
import { PDFParse } from "pdf-parse";
import { z } from "zod";

const app = express();
const port = Number(process.env.PORT || 8000);
const tokenSecret = process.env.JWT_SECRET;
const allowedOrigins = (process.env.FRONTEND_ORIGIN || "http://localhost:5173").split(",");
const groqApiUrl = process.env.GROQ_API_URL || "https://api.groq.com/openai/v1/chat/completions";
const groqModel = process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
const groqFallbackModel = "openai/gpt-oss-120b";
const googleClientId = process.env.GOOGLE_CLIENT_ID;
const googleClientSecret = process.env.GOOGLE_CLIENT_SECRET;
const googleRedirectUri = process.env.GOOGLE_REDIRECT_URI || "http://localhost:8000/api/integrations/gmail/callback";
const frontendOrigin = (process.env.FRONTEND_ORIGIN || "http://localhost:5173").split(",")[0].trim();
const gmailTokenKey = crypto.createHash("sha256").update(process.env.GMAIL_TOKEN_ENCRYPTION_KEY || tokenSecret || "development-only").digest();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    const allowed = ["application/pdf", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "text/plain"];
    callback(null, allowed.includes(file.mimetype));
  },
});
const planJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["task_type", "title", "subject", "deadline", "priority", "actions"],
  properties: {
    task_type: { type: "string", enum: ["assignment", "study_plan", "reminder", "event", "general"] },
    title: { type: "string" },
    subject: { type: ["string", "null"] },
    deadline: { type: ["string", "null"], pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    priority: { type: "string", enum: ["low", "medium", "high"] },
    actions: {
      type: "array",
      minItems: 1,
      maxItems: 5,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["type", "destination", "details", "requires_confirmation"],
        properties: {
          type: { type: "string", enum: ["create_task", "create_event", "prepare_email"] },
          destination: { type: "string", enum: ["mongodb", "gmail"] },
          details: { type: "string" },
          requires_confirmation: { type: "boolean" },
        },
      },
    },
  },
};

app.use(helmet());
app.use(cors({ origin: allowedOrigins, credentials: true }));
app.use(express.json({ limit: "1mb" }));

const schemaOptions = { timestamps: true, versionKey: false };
const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, maxlength: 120 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  passwordHash: { type: String, required: true },
  gmail: {
    connected: { type: Boolean, default: false },
    email: { type: String, default: "" },
    accessTokenEncrypted: { type: String, default: "" },
    refreshTokenEncrypted: { type: String, default: "" },
    expiresAt: { type: Date, default: null },
  },
}, schemaOptions);
const taskSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 240 },
  subject: { type: String, default: "" },
  deadline: { type: String, default: "" },
  priority: { type: String, enum: ["low", "medium", "high"], default: "medium" },
  completed: { type: Boolean, default: false },
}, schemaOptions);
const eventSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 240 },
  date: { type: String, default: "" },
  category: { type: String, default: "Event" },
}, schemaOptions);
const automationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  instruction: { type: String, required: true, maxlength: 4000 },
  taskType: { type: String, required: true },
  status: { type: String, enum: ["completed", "pending_approval", "failed"], required: true },
  actions: [{ type: mongoose.Schema.Types.Mixed }],
  timeSavedMinutes: { type: Number, default: 0 },
  createdAt: { type: Date, default: Date.now },
}, schemaOptions);
const documentSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  filename: { type: String, required: true, maxlength: 255 },
  content: { type: String, default: "" },
  category: { type: String, required: true },
  confidence: { type: Number, required: true },
  extracted: { type: mongoose.Schema.Types.Mixed, default: {} },
  status: { type: String, enum: ["understood", "review_required"], default: "understood" },
}, schemaOptions);
const User = mongoose.model("User", userSchema);
const Task = mongoose.model("Task", taskSchema);
const Event = mongoose.model("Event", eventSchema);
const Automation = mongoose.model("Automation", automationSchema);
const Document = mongoose.model("Document", documentSchema);

const authSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().max(254),
  password: z.string().min(8).max(128),
});
const taskInputSchema = z.object({
  title: z.string().trim().min(1).max(240),
  subject: z.string().trim().max(120).optional(),
  deadline: z.string().trim().max(32).optional(),
  priority: z.enum(["low", "medium", "high"]).optional(),
});
const planSchema = z.object({
  task_type: z.enum(["assignment", "study_plan", "reminder", "event", "general"]),
  title: z.string().trim().min(1).max(240),
  subject: z.string().trim().max(120).nullable(),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable(),
  priority: z.enum(["low", "medium", "high"]),
  actions: z.array(z.object({
    type: z.enum(["create_task", "create_event", "prepare_email"]),
    destination: z.enum(["mongodb", "gmail"]),
    details: z.string().trim().max(1000),
    requires_confirmation: z.boolean(),
  })).min(1).max(5),
}).superRefine((plan, context) => {
  for (const [index, action] of plan.actions.entries()) {
    const expectedDestination = action.type === "prepare_email" ? "gmail" : "mongodb";
    if (action.destination !== expectedDestination) {
      context.addIssue({ code: "custom", path: ["actions", index, "destination"], message: "Action destination does not match action type" });
    }
    if (action.type === "prepare_email" && !action.requires_confirmation) {
      context.addIssue({ code: "custom", path: ["actions", index, "requires_confirmation"], message: "External actions require confirmation" });
    }
  }
});

function parseBody(schema) {
  return (req, res, next) => {
    const result = schema.safeParse(req.body);
    if (!result.success) {
      return res.status(400).json({ error: "Invalid request", details: result.error.issues });
    }
    req.validatedBody = result.data;
    next();
  };
}

function authenticate(req, res, next) {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, "");
  if (!token || !tokenSecret) return res.status(401).json({ error: "Sign in to continue" });
  try {
    req.userId = jwt.verify(token, tokenSecret).sub;
    next();
  } catch {
    res.status(401).json({ error: "Session expired. Please sign in again." });
  }
}

function encryptSecret(value) {
  if (!value) return "";
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", gmailTokenKey, iv);
  const encrypted = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  return `${iv.toString("base64url")}.${cipher.getAuthTag().toString("base64url")}.${encrypted.toString("base64url")}`;
}

function decryptSecret(value) {
  if (!value) return "";
  const [ivPart, authTagPart, encryptedPart] = value.split(".");
  if (!ivPart || !authTagPart || !encryptedPart) throw new Error("Stored Gmail credential is invalid");
  const decipher = crypto.createDecipheriv("aes-256-gcm", gmailTokenKey, Buffer.from(ivPart, "base64url"));
  decipher.setAuthTag(Buffer.from(authTagPart, "base64url"));
  return Buffer.concat([
    decipher.update(Buffer.from(encryptedPart, "base64url")),
    decipher.final(),
  ]).toString("utf8");
}

function gmailConfigured() {
  return Boolean(googleClientId && googleClientSecret);
}

function gmailConnection(user) {
  return {
    configured: gmailConfigured(),
    connected: Boolean(user.gmail?.connected && user.gmail?.refreshTokenEncrypted),
    email: user.gmail?.email || "",
  };
}

async function exchangeGoogleCode(code) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: googleClientId,
      client_secret: googleClientSecret,
      redirect_uri: googleRedirectUri,
      grant_type: "authorization_code",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Google OAuth token exchange failed");
  return data;
}

async function getGoogleProfile(accessToken) {
  const response = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Could not load the connected Google account");
  return data;
}

async function getGmailAccessToken(user) {
  if (!user.gmail?.refreshTokenEncrypted) throw new Error("Gmail is not connected");
  if (user.gmail.expiresAt && new Date(user.gmail.expiresAt).getTime() > Date.now() + 60000) {
    return decryptSecret(user.gmail.accessTokenEncrypted);
  }
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: googleClientId,
      client_secret: googleClientSecret,
      refresh_token: decryptSecret(user.gmail.refreshTokenEncrypted),
      grant_type: "refresh_token",
    }),
    signal: AbortSignal.timeout(15000),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error_description || data.error || "Could not refresh the Gmail connection");
  user.gmail.accessTokenEncrypted = encryptSecret(data.access_token);
  user.gmail.expiresAt = new Date(Date.now() + Number(data.expires_in || 3600) * 1000);
  await user.save();
  return data.access_token;
}

function createRawEmail({ to, subject, body }) {
  const utf8Header = (value) => `=?UTF-8?B?${Buffer.from(value).toString("base64")}?=`;
  const message = [
    `To: ${to}`,
    `Subject: ${utf8Header(subject)}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    Buffer.from(body).toString("base64"),
  ].join("\r\n");
  return Buffer.from(message).toString("base64url");
}

function classifyDocument(text) {
  const normalized = text.toLowerCase();
  if (/(placement|campus drive|company|job role|registration)/.test(normalized)) {
    return { category: "Placement announcement", confidence: 0.92 };
  }
  if (/(examination|exam timetable|subject|paper)/.test(normalized)) {
    return { category: "Examination timetable", confidence: 0.90 };
  }
  if (/(assignment|submission|deadline)/.test(normalized)) {
    return { category: "Assignment notification", confidence: 0.91 };
  }
  return { category: "Uncertain", confidence: 0.35 };
}

function extractDocumentInfo(text, category) {
  const importantDates = text.match(/\b(?:\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|(?:\d{1,2}\s+[A-Za-z]+\s+\d{4}))\b/g) || [];
  const title = text.match(/(?:Notice|Announcement)[\s:\-]+(.+)/i)?.[1]?.trim() || null;
  const organization = text.match(/(?:Company|Organization)[\s:\-]+(.+)/i)?.[1]?.trim() || null;
  const role = text.match(/(?:Job Role|Position)[\s:\-]+(.+)/i)?.[1]?.trim() || null;
  return {
    title,
    organization,
    role,
    category,
    importantDates,
    reviewRequired: category === "Uncertain",
  };
}

function actionDeadline(action, deadline) {
  if (!deadline || !/(reminder|before)/i.test(action.details)) return deadline || "";
  const date = new Date(`${deadline}T12:00:00`);
  date.setDate(date.getDate() - 1);
  return toIsoDate(date);
}

function toIsoDate(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

async function extractDocumentText(file) {
  if (file.mimetype === "application/pdf") {
    const parser = new PDFParse({ data: file.buffer });
    try {
      const result = await parser.getText();
      return result.text;
    } finally {
      await parser.destroy();
    }
  }
  if (file.mimetype === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
    const result = await mammoth.extractRawText({ buffer: file.buffer });
    return result.value;
  }
  return file.buffer.toString("utf8");
}

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    database: mongoose.connection.readyState === 1 ? "connected" : "disconnected",
    groqConfigured: Boolean(process.env.GROQ_API_KEY),
  });
});

app.get("/api/integrations/gmail/status", authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    res.json(gmailConnection(user));
  } catch (error) {
    next(error);
  }
});

app.get("/api/integrations/gmail/connect", authenticate, (req, res) => {
  if (!gmailConfigured()) {
    return res.status(503).json({ error: "Google OAuth is not configured on the backend" });
  }
  const state = jwt.sign({ sub: req.userId, purpose: "gmail-oauth" }, tokenSecret, { expiresIn: "10m" });
  const params = new URLSearchParams({
    client_id: googleClientId,
    redirect_uri: googleRedirectUri,
    response_type: "code",
    scope: "openid email https://www.googleapis.com/auth/gmail.send",
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
    state,
  });
  res.json({ url: `https://accounts.google.com/o/oauth2/v2/auth?${params}` });
});

app.get("/api/integrations/gmail/callback", async (req, res) => {
  try {
    if (!gmailConfigured()) throw new Error("Google OAuth is not configured");
    const payload = jwt.verify(String(req.query.state), tokenSecret);
    if (payload.purpose !== "gmail-oauth") throw new Error("Invalid Gmail OAuth state");
    if (!req.query.code) throw new Error("Google did not return an authorization code");
    const tokens = await exchangeGoogleCode(String(req.query.code));
    const profile = await getGoogleProfile(tokens.access_token);
    const user = await User.findById(payload.sub);
    if (!user) throw new Error("The user for this Gmail connection no longer exists");
    if (!tokens.refresh_token && !user.gmail?.refreshTokenEncrypted) {
      throw new Error("Google did not return a refresh token. Revoke the app access and try again.");
    }
    user.gmail = {
      connected: true,
      email: profile.email || "",
      accessTokenEncrypted: encryptSecret(tokens.access_token),
      refreshTokenEncrypted: encryptSecret(tokens.refresh_token || decryptSecret(user.gmail?.refreshTokenEncrypted || "")),
      expiresAt: new Date(Date.now() + Number(tokens.expires_in || 3600) * 1000),
    };
    await user.save();
    res.redirect(`${frontendOrigin}/?gmail=connected`);
  } catch (error) {
    console.error("Gmail OAuth callback failed", error.message);
    res.redirect(`${frontendOrigin}/?gmail=error`);
  }
});

app.delete("/api/integrations/gmail", authenticate, async (req, res, next) => {
  try {
    const user = await User.findById(req.userId);
    if (!user) return res.status(404).json({ error: "User not found" });
    user.gmail = {
      connected: false,
      email: "",
      accessTokenEncrypted: "",
      refreshTokenEncrypted: "",
      expiresAt: null,
    };
    await user.save();
    res.status(204).end();
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/register", parseBody(authSchema), async (req, res, next) => {
  try {
    if (!tokenSecret) return res.status(503).json({ error: "JWT_SECRET is not configured" });
    const { name, email, password } = req.validatedBody;
    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) return res.status(409).json({ error: "An account with that email already exists" });
    const user = await User.create({
      name: name || email.split("@")[0],
      email,
      passwordHash: await bcrypt.hash(password, 12),
    });
    const token = jwt.sign({ sub: user.id }, tokenSecret, { expiresIn: "7d" });
    res.status(201).json({ token, user: { name: user.name, email: user.email } });
  } catch (error) {
    next(error);
  }
});

app.post("/api/auth/login", parseBody(authSchema), async (req, res, next) => {
  try {
    if (!tokenSecret) return res.status(503).json({ error: "JWT_SECRET is not configured" });
    const user = await User.findOne({ email: req.validatedBody.email.toLowerCase() });
    if (!user || !(await bcrypt.compare(req.validatedBody.password, user.passwordHash))) {
      return res.status(401).json({ error: "Email or password is incorrect" });
    }
    const token = jwt.sign({ sub: user.id }, tokenSecret, { expiresIn: "7d" });
    res.json({ token, user: { name: user.name, email: user.email } });
  } catch (error) {
    next(error);
  }
});

app.get("/api/dashboard", authenticate, async (req, res, next) => {
  try {
    const userId = req.userId;
    const [tasks, events, automations, completedTasks, recent] = await Promise.all([
      Task.countDocuments({ userId }),
      Event.countDocuments({ userId }),
      Automation.countDocuments({ userId }),
      Task.countDocuments({ userId, completed: true }),
      Automation.find({ userId }).sort({ createdAt: -1 }).limit(5).lean(),
    ]);
    const [pendingTasks, pendingApprovals, upcoming] = await Promise.all([
      Task.countDocuments({ userId, completed: false }),
      Automation.countDocuments({ userId, status: "pending_approval" }),
      Task.find({ userId, completed: false, deadline: { $ne: "" } }).sort({ deadline: 1 }).limit(5).lean(),
    ]);
    const saved = await Automation.aggregate([
      { $match: { userId: new mongoose.Types.ObjectId(userId), status: "completed" } },
      { $group: { _id: null, minutes: { $sum: "$timeSavedMinutes" } } },
    ]);
    res.json({
      totalTasks: tasks, completedTasks, pendingTasks, totalEvents: events,
      totalAutomations: automations, pendingApprovals,
      estimatedTimeSavedMinutes: saved[0]?.minutes || 0,
      recent, upcoming,
    });
  } catch (error) {
    next(error);
  }
});

app.get("/api/tasks", authenticate, async (req, res, next) => {
  try {
    res.json(await Task.find({ userId: req.userId }).sort({ completed: 1, deadline: 1, createdAt: -1 }).lean());
  } catch (error) {
    next(error);
  }
});

app.post("/api/tasks", authenticate, parseBody(taskInputSchema), async (req, res, next) => {
  try {
    const task = await Task.create({ ...req.validatedBody, userId: req.userId });
    res.status(201).json(task);
  } catch (error) {
    next(error);
  }
});

app.patch("/api/tasks/:id", authenticate, async (req, res, next) => {
  try {
    const result = z.object({ completed: z.boolean() }).safeParse(req.body);
    if (!result.success) return res.status(400).json({ error: "completed must be a boolean" });
    const task = await Task.findOneAndUpdate(
      { _id: req.params.id, userId: req.userId },
      { completed: result.data.completed },
      { new: true, runValidators: true },
    );
    if (!task) return res.status(404).json({ error: "Task not found" });
    res.json(task);
  } catch (error) {
    next(error);
  }
});

app.get("/api/events", authenticate, async (req, res, next) => {
  try {
    res.json(await Event.find({ userId: req.userId }).sort({ date: 1 }).lean());
  } catch (error) {
    next(error);
  }
});

app.get("/api/documents", authenticate, async (req, res, next) => {
  try {
    res.json(await Document.find({ userId: req.userId }).sort({ createdAt: -1 }).lean());
  } catch (error) {
    next(error);
  }
});

app.post("/api/documents", authenticate, upload.single("file"), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Upload a PDF, DOCX, or TXT file" });
    const text = (await extractDocumentText(req.file)).trim();
    if (!text) return res.status(400).json({ error: "The document contains no readable text" });
    const classification = classifyDocument(text);
    const extracted = extractDocumentInfo(text, classification.category);
    const document = await Document.create({
      userId: req.userId,
      filename: req.file.originalname,
      content: text.slice(0, 50000),
      category: classification.category,
      confidence: classification.confidence,
      extracted,
      status: extracted.reviewRequired ? "review_required" : "understood",
    });
    res.status(201).json(document);
  } catch (error) {
    if (error instanceof multer.MulterError && error.code === "LIMIT_FILE_SIZE") {
      return res.status(413).json({ error: "The document exceeds 10 MB" });
    }
    next(error);
  }
});

app.get("/api/automations", authenticate, async (req, res, next) => {
  try {
    res.json(await Automation.find({ userId: req.userId }).sort({ createdAt: -1 }).lean());
  } catch (error) {
    next(error);
  }
});

app.post("/api/automations", authenticate, async (req, res, next) => {
  try {
    const instructionResult = z.string().trim().min(4).max(4000).safeParse(req.body.instruction);
    if (!instructionResult.success) return res.status(400).json({ error: "Enter an instruction between 4 and 4,000 characters" });
    req.validatedInstruction = instructionResult.data;
    if (!process.env.GROQ_API_KEY) {
      return res.status(503).json({ error: "Groq AI is not configured on the backend. Add GROQ_API_KEY and restart the API." });
    }
    let response;
    let usedModel = groqModel;
    try {
      response = await requestGroq(groqModel, instructionResult.data);
      if (!response.ok && response.status === 404 && groqModel !== groqFallbackModel) {
        console.warn(`Groq model ${groqModel} is unavailable; retrying with ${groqFallbackModel}`);
        usedModel = groqFallbackModel;
        response = await requestGroq(groqFallbackModel, instructionResult.data);
      }
    } catch (error) {
      console.error("Groq AI request failed", error.name, error.message);
      return res.status(502).json({ error: "Groq AI could not be reached. Check the network connection and try again." });
    }
    if (!response.ok) {
      const errorText = await response.text();
      console.error("Groq AI API request failed", response.status, usedModel, errorText.slice(0, 1000));
      return res.status(providerStatus(response.status)).json({ error: providerErrorMessage(response.status) });
    }
    let planResult = await parseGroqPlan(response);
    if (planResult.kind === "error") {
      return res.status(502).json({ error: planResult.message });
    }
    if (!planResult.success) {
      console.warn("Groq AI response failed validation; requesting a schema-corrected plan", planResult.error.issues);
      try {
        response = await requestGroq(
          usedModel,
          `${instructionResult.data}\n\nYour previous response failed the required JSON schema. Return only a corrected JSON object that exactly matches the schema. Do not add prose, comments, or extra fields.`,
        );
      } catch (error) {
        console.error("Groq AI schema retry failed", error.name, error.message);
        return res.status(502).json({ error: "Groq AI could not be reached. Check the network connection and try again." });
      }
      if (!response.ok) {
        const errorText = await response.text();
        console.error("Groq AI schema retry failed", response.status, usedModel, errorText.slice(0, 1000));
        return res.status(providerStatus(response.status)).json({ error: providerErrorMessage(response.status) });
      }
      planResult = await parseGroqPlan(response);
      if (planResult.kind === "error") {
        return res.status(502).json({ error: planResult.message });
      }
      if (!planResult.success) {
        console.error("Groq AI schema retry failed validation", planResult.error.issues);
        return res.status(502).json({ error: "Groq AI returned a plan that failed validation. No task was created." });
      }
    }

    const plan = planResult.data;
    const actions = [];
    for (const action of plan.actions) {
      if (action.type === "create_task") {
        const deadline = actionDeadline(action, plan.deadline);
        if (action.requires_confirmation) {
          actions.push({
            ...action,
            status: "pending_approval",
            title: plan.title,
            subject: plan.subject || "",
            deadline,
            priority: plan.priority,
          });
          continue;
        }
        const task = await Task.create({
          userId: req.userId, title: plan.title, subject: plan.subject || "",
          deadline, priority: plan.priority,
        });

        actions.push({ ...action, status: "completed", resourceId: task.id });
      } else if (action.type === "create_event") {
        if (action.requires_confirmation) {
          actions.push({
            ...action,
            status: "pending_approval",
            title: plan.title,
            date: plan.deadline || "",
            category: plan.task_type,
          });
          continue;
        }
        const event = await Event.create({
          userId: req.userId, title: plan.title, date: plan.deadline || "",
          category: plan.task_type,
        });
        actions.push({ ...action, status: "completed", resourceId: event.id });
      } else {
        actions.push({ ...action, status: "pending_approval" });
      }
    }
    const status = actions.some((action) => action.status === "pending_approval") ? "pending_approval" : "completed";
    const automation = await Automation.create({
      userId: req.userId,
      instruction: instructionResult.data,
      taskType: plan.task_type,
      status,
      actions,
      timeSavedMinutes: status === "completed" ? 5 : 0,
    });
    res.status(201).json({ automation, plan, actions });
  } catch (error) {
    next(error);
  }
});

app.post("/api/automations/:id/actions/:index/send", authenticate, async (req, res, next) => {
  try {
    const input = z.object({
      to: z.string().trim().email().max(254),
      subject: z.string().trim().min(1).max(998),
      body: z.string().trim().min(1).max(10000),
    }).safeParse(req.body);
    if (!input.success) return res.status(400).json({ error: "Enter a valid recipient, subject, and email body" });

    const automation = await Automation.findOne({ _id: req.params.id, userId: req.userId });
    if (!automation) return res.status(404).json({ error: "Automation not found" });
    const actionIndex = Number(req.params.index);
    const action = automation.actions[actionIndex];
    if (!action || action.type !== "prepare_email" || action.status !== "pending_approval") {
      return res.status(409).json({ error: "This email action is not awaiting approval" });
    }

    const user = await User.findById(req.userId);
    if (!user || !user.gmail?.connected) {
      return res.status(409).json({ error: "Connect Gmail before sending this email" });
    }
    const accessToken = await getGmailAccessToken(user);
    const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw: createRawEmail(input.data) }),
      signal: AbortSignal.timeout(30000),
    });
    const result = await response.json();
    if (!response.ok) {
      console.error("Gmail send failed", response.status, result.error?.message);
      return res.status(502).json({ error: "Gmail rejected the send request. Reconnect your account and try again." });
    }

    automation.actions[actionIndex] = {
      ...action,
      status: "sent",
      sentAt: new Date(),
      messageId: result.id,
    };
    if (!automation.actions.some((item) => item.status === "pending_approval")) {
      automation.status = "completed";
      automation.timeSavedMinutes = 5;
    }
    await automation.save();
    res.json({ messageId: result.id, automation });
  } catch (error) {
    next(error);
  }
});

async function parseGroqPlan(response) {
  const providerResult = await response.json();
  const content = providerResult.choices?.[0]?.message?.content
    ?? providerResult.completion_message?.content?.text;
  if (typeof content !== "string") {
    return { kind: "error", message: "Groq AI returned an unsupported response. No task was created." };
  }
  let decoded;
  try {
    decoded = JSON.parse(content);
  } catch {
    return { kind: "error", message: "Groq AI returned invalid JSON. No task was created." };
  }
  return planSchema.safeParse(decoded);
}

function requestGroq(model, instruction) {
  return fetch(groqApiUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: "Translate the user instruction into the provided JSON schema. The task_type classifies the request; it is not the action type. create_task actions must use destination mongodb. Never invent dates, recipients, or subjects. For email actions always set requires_confirmation true." },
        { role: "user", content: instruction },
      ],
      response_format: {
        type: "json_schema",
        json_schema: {
          name: "campus_action_plan",
          strict: true,
          schema: planJsonSchema,
        },
      },
      temperature: 0,
    }),
    signal: AbortSignal.timeout(30000),
  });

}

app.post("/api/automations/:id/actions/:index/approve", authenticate, async (req, res, next) => {
  try {
    const automation = await Automation.findOne({ _id: req.params.id, userId: req.userId });
    if (!automation) return res.status(404).json({ error: "Automation not found" });
    const actionIndex = Number(req.params.index);
    const action = automation.actions[actionIndex];
    if (!action || action.status !== "pending_approval" || action.type === "prepare_email") {
      return res.status(409).json({ error: "This action is not awaiting approval" });
    }

    let resourceId;
    if (action.type === "create_task") {
      const task = await Task.create({
        userId: req.userId,
        title: action.title,
        subject: action.subject || "",
        deadline: action.deadline || "",
        priority: action.priority || "medium",
      });
      resourceId = task.id;
    } else if (action.type === "create_event") {
      const event = await Event.create({
        userId: req.userId,
        title: action.title,
        date: action.date || "",
        category: action.category || "Event",
      });
      resourceId = event.id;
    } else {
      return res.status(409).json({ error: "This action cannot be approved here" });
    }

    automation.actions[actionIndex] = {
      ...action,
      status: "completed",
      resourceId,
      approvedAt: new Date(),
    };
    if (!automation.actions.some((item) => item.status === "pending_approval")) {
      automation.status = "completed";
      automation.timeSavedMinutes = 5;
    }
    await automation.save();
    res.json({ automation });
  } catch (error) {
    next(error);
  }
});

function providerStatus(status) {
  if ([400, 401, 403, 404, 429].includes(status)) return status;
  return 502;
}

function providerErrorMessage(status) {
  if (status === 401 || status === 403) return "Groq AI rejected the API key. Verify GROQ_API_KEY on the backend.";
  if (status === 429) return "Groq AI rate limit reached. Wait a moment and retry.";
  if (status === 404) return "The configured Groq AI model was not found. Verify GROQ_MODEL.";
  if (status === 400) return "Groq AI rejected the request payload. Check the configured endpoint and model.";
  if (status >= 500) return "Groq AI is temporarily unavailable. Please retry.";
  return "Groq AI could not process the request. Please retry.";
}

app.use((error, _req, res, _next) => {
  console.error(error);
  if (error?.code === 11000) return res.status(409).json({ error: "An account with that email already exists" });
  res.status(500).json({ error: "An unexpected server error occurred" });
});

async function start() {
  if (!tokenSecret || tokenSecret.length < 32) throw new Error("JWT_SECRET must be set to at least 32 characters in backend/.env");
  if (!process.env.MONGODB_URI) throw new Error("MONGODB_URI must be set in backend/.env");
  await mongoose.connect(process.env.MONGODB_URI);
  app.listen(port, () => console.log(`College Task Autopilot API listening on http://localhost:${port}`));
}

start().catch((error) => {
  console.error(`Unable to start API: ${error.message}`);
  process.exitCode = 1;
});
