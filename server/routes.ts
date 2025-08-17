import type { Express } from "express";
import { createServer, type Server } from "http";
import { storage } from "./storage";
import { insertBotUserSchema } from "@shared/schema";
import { z } from "zod";

export async function registerRoutes(app: Express): Promise<Server> {
  // Bot users API endpoints
  app.get("/api/bot-users", async (req, res) => {
    try {
      // This is mainly for debugging - get all bot users
      // In production, you might want to add authentication
      const users = Array.from((storage as any).botUsers.values());
      res.json(users);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch bot users" });
    }
  });

  app.get("/api/bot-users/:telegramId", async (req, res) => {
    try {
      const { telegramId } = req.params;
      const user = await storage.getBotUserByTelegramId(telegramId);
      
      if (!user) {
        return res.status(404).json({ message: "User not found" });
      }
      
      res.json(user);
    } catch (error) {
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  app.post("/api/bot-users", async (req, res) => {
    try {
      const validatedData = insertBotUserSchema.parse(req.body);
      
      // Check if user already exists
      const existingUser = await storage.getBotUserByTelegramId(validatedData.telegramId);
      if (existingUser) {
        return res.status(409).json({ message: "User already exists" });
      }
      
      // Check nickname uniqueness if provided
      if (validatedData.nickname) {
        const existingNickname = await storage.getBotUserByNickname(validatedData.nickname);
        if (existingNickname) {
          return res.status(409).json({ message: "Nickname already taken" });
        }
      }
      
      const user = await storage.createBotUser(validatedData);
      res.status(201).json(user);
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({ message: "Invalid data", errors: error.errors });
      }
      res.status(500).json({ message: "Failed to create user" });
    }
  });

  app.patch("/api/bot-users/:id", async (req, res) => {
    try {
      const { id } = req.params;
      const updates = req.body;
      
      // Validate nickname uniqueness if being updated
      if (updates.nickname) {
        const existingNickname = await storage.getBotUserByNickname(updates.nickname);
        if (existingNickname && existingNickname.id !== id) {
          return res.status(409).json({ message: "Nickname already taken" });
        }
      }
      
      const updatedUser = await storage.updateBotUser(id, updates);
      
      if (!updatedUser) {
        return res.status(404).json({ message: "User not found" });
      }
      
      res.json(updatedUser);
    } catch (error) {
      res.status(500).json({ message: "Failed to update user" });
    }
  });

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  const httpServer = createServer(app);
  return httpServer;
}
