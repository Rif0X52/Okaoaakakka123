import { type User, type InsertUser, type BotUser, type InsertBotUser } from "@shared/schema";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import { join } from "path";

export interface IStorage {
  getUser(id: string): Promise<User | undefined>;
  getUserByUsername(username: string): Promise<User | undefined>;
  createUser(user: InsertUser): Promise<User>;

  // Bot user methods
  getBotUsers(): Promise<BotUser[]>;
  getBotUser(id: string): Promise<BotUser | undefined>;
  getBotUserByTelegramId(telegramId: string): Promise<BotUser | undefined>;
  getBotUsersByTelegramId(telegramId: string): Promise<BotUser[]>;
  getBotUserByNickname(nickname: string): Promise<BotUser | undefined>;
  createBotUser(user: InsertBotUser): Promise<BotUser>;
  updateBotUser(id: string, updates: Partial<BotUser>): Promise<BotUser | undefined>;
  deleteBotUser(id: string): Promise<boolean>;
  addHamsters(userId: string, amount: number): Promise<BotUser | null>;
  getBotUserByReferralCode(code: string): Promise<BotUser | null>;
  generateReferralCode(userId: string): Promise<string | null>;
}

export class FileStorage implements IStorage {
  private dataDir: string;
  private usersFile: string;
  private botUsersFile: string;

  constructor() {
    this.dataDir = join(process.cwd(), 'data');
    this.usersFile = join(this.dataDir, 'users.json');
    this.botUsersFile = join(this.dataDir, 'bot_users.json');
    this.ensureDataDirectory();
  }

  private async ensureDataDirectory(): Promise<void> {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
    } catch (error) {
      console.error('Error creating data directory:', error);
    }
  }

  private async readJsonFile<T>(filePath: string, defaultValue: T): Promise<T> {
    try {
      const data = await fs.readFile(filePath, 'utf-8');
      return JSON.parse(data);
    } catch (error) {
      // If file doesn't exist, return default value
      return defaultValue;
    }
  }

  private async writeJsonFile<T>(filePath: string, data: T): Promise<void> {
    try {
      await fs.writeFile(filePath, JSON.stringify(data, null, 2), 'utf-8');
    } catch (error) {
      console.error(`Error writing to ${filePath}:`, error);
    }
  }

  private async getUsers(): Promise<User[]> {
    return await this.readJsonFile(this.usersFile, []);
  }

  private async saveUsers(users: User[]): Promise<void> {
    await this.writeJsonFile(this.usersFile, users);
  }

  async getBotUsers(): Promise<BotUser[]> {
    return await this.readJsonFile(this.botUsersFile, []);
  }

  private async saveBotUsers(botUsers: BotUser[]): Promise<void> {
    await this.writeJsonFile(this.botUsersFile, botUsers);
  }

  async getUser(id: string): Promise<User | undefined> {
    const users = await this.getUsers();
    return users.find(user => user.id === id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    const users = await this.getUsers();
    return users.find(user => user.username === username);
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const users = await this.getUsers();
    const id = randomUUID();
    const user: User = { ...insertUser, id };
    users.push(user);
    await this.saveUsers(users);
    return user;
  }

  async getBotUser(id: string): Promise<BotUser | undefined> {
    const botUsers = await this.getBotUsers();
    return botUsers.find(user => user.id === id);
  }

  async getBotUserByTelegramId(telegramId: string): Promise<BotUser | undefined> {
    const botUsers = await this.getBotUsers();
    return botUsers.find(user => user.telegramId === telegramId);
  }

  async getBotUsersByTelegramId(telegramId: string): Promise<BotUser[]> {
    const botUsers = await this.getBotUsers();
    return botUsers.filter(user => user.telegramId === telegramId);
  }

  async getBotUserByNickname(nickname: string): Promise<BotUser | undefined> {
    const botUsers = await this.getBotUsers();
    return botUsers.find(user => user.nickname === nickname);
  }

  async createBotUser(insertBotUser: InsertBotUser): Promise<BotUser> {
    const botUsers = await this.getBotUsers();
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
      registrationStep: insertBotUser.registrationStep ?? "none",
      hamsters: insertBotUser.hamsters ?? "0", // Initialize hamsters
      referralCode: null, // Initialize referral code
      referredBy: insertBotUser.referredBy ?? null, // Properly set referredBy
    };
    botUsers.push(botUser);
    await this.saveBotUsers(botUsers);
    return botUser;
  }

  async updateBotUser(id: string, updates: Partial<BotUser>): Promise<BotUser | undefined> {
    const botUsers = await this.getBotUsers();
    const userIndex = botUsers.findIndex(user => user.id === id);

    if (userIndex === -1) {
      return undefined;
    }

    const updatedUser: BotUser = { ...botUsers[userIndex], ...updates };
    botUsers[userIndex] = updatedUser;
    await this.saveBotUsers(botUsers);
    return updatedUser;
  }

  async deleteBotUser(id: string): Promise<boolean> {
    const botUsers = await this.getBotUsers();
    const initialLength = botUsers.length;
    const filteredUsers = botUsers.filter(user => user.id !== id);

    if (filteredUsers.length === initialLength) {
      return false; // User not found
    }

    await this.saveBotUsers(filteredUsers);
    return true;
  }

  async addHamsters(userId: string, amount: number): Promise<BotUser | null> {
    try {
      const user = await this.getBotUser(userId);
      if (!user) return null;

      const currentHamsters = parseInt(user.hamsters || '0');
      const newAmount = currentHamsters + amount;

      const updatedUser = await this.updateBotUser(userId, { hamsters: newAmount.toString() });
      return updatedUser || null;
    } catch (error) {
      console.error('Error adding hamsters:', error);
      return null;
    }
  }

  async getBotUserByReferralCode(code: string): Promise<BotUser | null> {
    const botUsers = await this.getBotUsers();
    const user = botUsers.find(u => u.referralCode === code);
    return user || null;
  }

  async generateReferralCode(userId: string): Promise<string | null> {
    const user = await this.getBotUser(userId);
    if (!user) return null;

    if (user.referralCode) {
      return user.referralCode; // Return existing code if already generated
    }

    // Generate unique referral code
    const code = `ref_${user.telegramId}_${randomUUID().slice(0, 8)}`; // Shortened UUID for brevity

    const updatedUser = await this.updateBotUser(userId, { referralCode: code });
    return updatedUser ? updatedUser.referralCode : null;
  }
}

export const storage = new FileStorage();