import { type User, type InsertUser, type BotUser, type InsertBotUser } from "@shared/schema";
import { randomUUID } from "crypto";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;
  
  // Bot user methods
  getBotUser(id: string): Promise<BotUser | undefined>;
  getBotUserByTelegramId(telegramId: string): Promise<BotUser | undefined>;
  getBotUserByNickname(nickname: string): Promise<BotUser | undefined>;
  createBotUser(user: InsertBotUser): Promise<BotUser>;
  updateBotUser(id: string, updates: Partial<BotUser>): Promise<BotUser | undefined>;
}

export class MemStorage implements IStorage {
  private users: Map<string, User>;
  private botUsers: Map<string, BotUser>;

  constructor() {
    this.users = new Map();
    this.botUsers = new Map();
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.get(id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return Array.from(this.users.values()).find(
      (user) => user.username === username,
    );
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { ...insertUser, id };
    this.users.set(id, user);
    return user;
  }

  async getBotUser(id: string): Promise<BotUser | undefined> {
    return this.botUsers.get(id);
  }

  async getBotUserByTelegramId(telegramId: string): Promise<BotUser | undefined> {
    return Array.from(this.botUsers.values()).find(
      (user) => user.telegramId === telegramId,
    );
  }

  async getBotUserByNickname(nickname: string): Promise<BotUser | undefined> {
    return Array.from(this.botUsers.values()).find(
      (user) => user.nickname === nickname,
    );
  }

  async createBotUser(insertBotUser: InsertBotUser): Promise<BotUser> {
    const id = randomUUID();
    const botUser: BotUser = { 
      ...insertBotUser, 
      id,
      firstName: insertBotUser.firstName ?? null,
      lastName: insertBotUser.lastName ?? null,
      username: insertBotUser.username ?? null,
      password: insertBotUser.password ?? null,
      phoneNumber: insertBotUser.phoneNumber ?? null,
      isRegistered: insertBotUser.isRegistered ?? false,
      registrationStep: insertBotUser.registrationStep ?? "none"
    };
    this.botUsers.set(id, botUser);
    return botUser;
  }

  async updateBotUser(id: string, updates: Partial<BotUser>): Promise<BotUser | undefined> {
    const existingUser = this.botUsers.get(id);
    if (!existingUser) {
      return undefined;
    }
    
    const updatedUser: BotUser = { ...existingUser, ...updates };
    this.botUsers.set(id, updatedUser);
    return updatedUser;
  }
}

export const storage = new MemStorage();
