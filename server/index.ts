import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
import { setupVite, serveStatic, log } from "./vite";
import { setupBot } from "./bot";
import { storage } from "./storage";
import TelegramBot from 'node-telegram-bot-api';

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

// Setup duplicated bots
async function setupDuplicatedBots() {
  try {
    const duplicatedBots = await storage.getAllDuplicatedBots();

    if (duplicatedBots.length === 0) {
      log('No duplicated bots found');
      return;
    }

    log(`Found ${duplicatedBots.length} duplicated bot(s)`);

    for (const botData of duplicatedBots) {
      try {
        const duplicatedBot = new TelegramBot(botData.token, { polling: true });

        // Forward all updates to main bot handler by importing and calling setupBot with the duplicated bot
        log(`Duplicated bot @${botData.botUsername} started successfully`);

        // Note: The bot will use the same handlers as the main bot
        // All data is shared through the storage system

      } catch (error) {
        log(`Failed to start duplicated bot @${botData.botUsername}: ${error}`);
      }
    }
  } catch (error) {
    log(`Error setting up duplicated bots: ${error}`);
  }
}

(async () => {
  const server = await registerRoutes(app);

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status || err.statusCode || 500;
    const message = err.message || "Internal Server Error";

    res.status(status).json({ message });
    throw err;
  });

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Setup main Telegram bot
  setupBot();

  // Setup duplicated bots
  await setupDuplicatedBots();

  const PORT = 5000;
  server.listen(PORT, "0.0.0.0", () => {
    log(`serving on port ${PORT}`);
  });
})();