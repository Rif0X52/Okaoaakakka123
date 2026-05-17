import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { setupBot, bot } from "./bot";
import { storage } from "./storage";
import { join } from "path";

const app = express();
app.use(express.json());
app.use(express.urlencoded({ extended: false }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok", message: "Bot is running" });
});

app.post("/bot-webhook", express.json(), (req, res) => {
  bot.processUpdate(req.body);
  res.sendStatus(200);
});

(async () => {
  // Connect to MongoDB first
  try {
    await storage.connect();
    // Migrate data from JSON files on first run
    await storage.initializeFromJson(join(process.cwd(), 'data'));
  } catch (error) {
    log(`MongoDB connection failed: ${error}`);
    process.exit(1);
  }

  const server = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  setupBot();

  // Set webhook if WEBHOOK_URL is provided
  const webhookUrl = process.env.WEBHOOK_URL;
  if (webhookUrl) {
    const fullWebhookUrl = `${webhookUrl}/bot-webhook`;
    try {
      await bot.setWebHook(fullWebhookUrl);
      log(`Webhook set to: ${fullWebhookUrl}`);
    } catch (error) {
      log(`Failed to set webhook: ${error}`);
    }
  }

  const PORT = 5000;
  server.listen(PORT, "0.0.0.0", () => {
    log(`serving on port ${PORT}`);
  });
})();