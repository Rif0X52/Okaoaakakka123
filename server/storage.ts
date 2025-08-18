import { type User, type InsertUser, type BotUser, type InsertBotUser, type AdTask, type InsertAdTask, type AdSubscription, type InsertAdSubscription, type PenaltyCheck, type InsertPenaltyCheck, type Message, type InsertMessage, type Chat, type InsertChat, type WebMessage, type InsertWebMessage } from "@shared/schema";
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

  // Ad task methods
  createAdTask(task: InsertAdTask): Promise<AdTask>;
  getAdTasks(): Promise<AdTask[]>;
  getActiveAdTasks(): Promise<AdTask[]>;
  getAdTask(id: string): Promise<AdTask | null>;
  updateAdTask(id: string, updates: Partial<AdTask>): Promise<AdTask | null>;
  deleteAdTask(id: string): Promise<boolean>;

  // Ad subscription methods
  createAdSubscription(subscription: InsertAdSubscription): Promise<AdSubscription>;
  getAdSubscription(userId: string, taskId: string): Promise<AdSubscription | null>;
  updateAdSubscription(id: string, updates: Partial<AdSubscription>): Promise<AdSubscription | null>;
  getUserAdSubscriptions(userId: string): Promise<AdSubscription[]>;

  // Penalty check methods
  createPenaltyCheck(penaltyCheck: InsertPenaltyCheck): Promise<PenaltyCheck>;
  getPendingPenaltyChecks(): Promise<PenaltyCheck[]>;
  updatePenaltyCheck(id: string, updates: Partial<PenaltyCheck>): Promise<PenaltyCheck | null>;

  // Message methods
  createMessage(message: InsertMessage): Promise<Message>;
  getMessages(): Promise<Message[]>;
  getMessagesByChat(chatId?: string): Promise<Message[]>;
  getRecentMessages(chatId: string, limit?: number): Promise<Message[]>;

  // Chat methods
  createChat(chat: InsertChat): Promise<Chat>;
  getChats(): Promise<Chat[]>;
  getChat(telegramChatId: string): Promise<Chat | null>;
  updateChat(telegramChatId: string, updates: Partial<Chat>): Promise<Chat | null>;

  // Web message methods
  createWebMessage(webMessage: InsertWebMessage): Promise<WebMessage>;
  getPendingWebMessages(): Promise<WebMessage[]>;
  markWebMessageSent(id: string): Promise<WebMessage | null>;
}

export class FileStorage implements IStorage {
  private dataDir: string;
  private usersFile: string;
  private botUsersFile: string;
  private adTasksFile: string;
  private adSubscriptionsFile: string;
  private penaltyChecksFile: string;
  private messagesFile: string;
  private chatsFile: string;
  private webMessagesFile: string;

  constructor() {
    this.dataDir = join(process.cwd(), 'data');
    this.usersFile = join(this.dataDir, 'users.json');
    this.botUsersFile = join(this.dataDir, 'bot_users.json');
    this.adTasksFile = join(this.dataDir, 'ad_tasks.json');
    this.adSubscriptionsFile = join(this.dataDir, 'ad_subscriptions.json');
    this.penaltyChecksFile = join(this.dataDir, 'penalty_checks.json');
    this.messagesFile = join(this.dataDir, 'messages.json');
    this.chatsFile = join(this.dataDir, 'chats.json');
    this.webMessagesFile = join(this.dataDir, 'web_messages.json');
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

  async getAdTasks(): Promise<AdTask[]> {
    return await this.readJsonFile(this.adTasksFile, []);
  }

  private async saveAdTasks(adTasks: AdTask[]): Promise<void> {
    await this.writeJsonFile(this.adTasksFile, adTasks);
  }

  private async getAdSubscriptions(): Promise<AdSubscription[]> {
    return await this.readJsonFile(this.adSubscriptionsFile, []);
  }

  private async saveAdSubscriptions(adSubscriptions: AdSubscription[]): Promise<void> {
    await this.writeJsonFile(this.adSubscriptionsFile, adSubscriptions);
  }

  private async getPenaltyChecks(): Promise<PenaltyCheck[]> {
    return await this.readJsonFile(this.penaltyChecksFile, []);
  }

  private async savePenaltyChecks(penaltyChecks: PenaltyCheck[]): Promise<void> {
    await this.writeJsonFile(this.penaltyChecksFile, penaltyChecks);
  }

  async getMessages(): Promise<Message[]> {
    return await this.readJsonFile(this.messagesFile, []);
  }

  private async saveMessages(messages: Message[]): Promise<void> {
    await this.writeJsonFile(this.messagesFile, messages);
  }

  async getChats(): Promise<Chat[]> {
    return await this.readJsonFile(this.chatsFile, []);
  }

  private async saveChats(chats: Chat[]): Promise<void> {
    await this.writeJsonFile(this.chatsFile, chats);
  }

  private async getWebMessages(): Promise<WebMessage[]> {
    return await this.readJsonFile(this.webMessagesFile, []);
  }

  private async saveWebMessages(webMessages: WebMessage[]): Promise<void> {
    await this.writeJsonFile(this.webMessagesFile, webMessages);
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

  async createAdTask(insertAdTask: InsertAdTask): Promise<AdTask> {
    const adTasks = await this.getAdTasks();
    const id = randomUUID();
    const adTask: AdTask = { 
      ...insertAdTask, 
      id,
      subscribersGot: insertAdTask.subscribersGot || "0",
      rewardPerSubscriber: insertAdTask.rewardPerSubscriber || "600",
      isActive: insertAdTask.isActive ?? true
    };
    adTasks.push(adTask);
    await this.saveAdTasks(adTasks);
    return adTask;
  }

  async getActiveAdTasks(): Promise<AdTask[]> {
    const adTasks = await this.getAdTasks();
    return adTasks.filter(task => task.isActive && parseInt(task.remainingAmount) > 0);
  }

  async getAdTask(id: string): Promise<AdTask | null> {
    const adTasks = await this.getAdTasks();
    return adTasks.find(task => task.id === id) || null;
  }

  async updateAdTask(id: string, updates: Partial<AdTask>): Promise<AdTask | null> {
    const adTasks = await this.getAdTasks();
    const taskIndex = adTasks.findIndex(task => task.id === id);

    if (taskIndex === -1) {
      return null;
    }

    const updatedTask: AdTask = { ...adTasks[taskIndex], ...updates };
    adTasks[taskIndex] = updatedTask;
    await this.saveAdTasks(adTasks);
    return updatedTask;
  }

  async deleteAdTask(id: string): Promise<boolean> {
    const adTasks = await this.getAdTasks();
    const initialLength = adTasks.length;
    const filteredTasks = adTasks.filter(task => task.id !== id);

    if (filteredTasks.length === initialLength) {
      return false;
    }

    await this.saveAdTasks(filteredTasks);
    return true;
  }



  async createAdSubscription(insertAdSubscription: InsertAdSubscription): Promise<AdSubscription> {
    const adSubscriptions = await this.getAdSubscriptions();
    const id = randomUUID();
    const adSubscription: AdSubscription = { 
      ...insertAdSubscription, 
      id,
      subscribed: insertAdSubscription.subscribed ?? false,
      rewardClaimed: insertAdSubscription.rewardClaimed ?? false,
      subscribedAt: insertAdSubscription.subscribedAt || null
    };
    adSubscriptions.push(adSubscription);
    await this.saveAdSubscriptions(adSubscriptions);
    return adSubscription;
  }

  async getAdSubscription(userId: string, taskId: string): Promise<AdSubscription | null> {
    const adSubscriptions = await this.getAdSubscriptions();
    return adSubscriptions.find(sub => sub.userId === userId && sub.taskId === taskId) || null;
  }

  async updateAdSubscription(id: string, updates: Partial<AdSubscription>): Promise<AdSubscription | null> {
    const adSubscriptions = await this.getAdSubscriptions();
    const subIndex = adSubscriptions.findIndex(sub => sub.id === id);

    if (subIndex === -1) {
      return null;
    }

    const updatedSub: AdSubscription = { ...adSubscriptions[subIndex], ...updates };
    adSubscriptions[subIndex] = updatedSub;
    await this.saveAdSubscriptions(adSubscriptions);
    return updatedSub;
  }

  async getUserAdSubscriptions(userId: string): Promise<AdSubscription[]> {
    const adSubscriptions = await this.getAdSubscriptions();
    return adSubscriptions.filter(sub => sub.userId === userId);
  }

  async createPenaltyCheck(insertPenaltyCheck: InsertPenaltyCheck): Promise<PenaltyCheck> {
    const penaltyChecks = await this.getPenaltyChecks();
    const id = randomUUID();
    const penaltyCheck: PenaltyCheck = {
      ...insertPenaltyCheck,
      id,
      checked: insertPenaltyCheck.checked ?? false,
      createdAt: new Date().toISOString()
    };
    penaltyChecks.push(penaltyCheck);
    await this.savePenaltyChecks(penaltyChecks);
    return penaltyCheck;
  }

  async getPendingPenaltyChecks(): Promise<PenaltyCheck[]> {
    const penaltyChecks = await this.getPenaltyChecks();
    return penaltyChecks.filter(check => !check.checked);
  }

  async updatePenaltyCheck(id: string, updates: Partial<PenaltyCheck>): Promise<PenaltyCheck | null> {
    const penaltyChecks = await this.getPenaltyChecks();
    const checkIndex = penaltyChecks.findIndex(check => check.id === id);

    if (checkIndex === -1) {
      return null;
    }

    const updatedCheck: PenaltyCheck = { ...penaltyChecks[checkIndex], ...updates };
    penaltyChecks[checkIndex] = updatedCheck;
    await this.savePenaltyChecks(penaltyChecks);
    return updatedCheck;
  }

  // Message methods
  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const messages = await this.getMessages();
    const id = randomUUID();
    const message: Message = {
      ...insertMessage,
      id,
      createdAt: new Date().toISOString()
    };
    messages.push(message);
    await this.saveMessages(messages);
    return message;
  }

  async getMessagesByChat(chatId?: string): Promise<Message[]> {
    const messages = await this.getMessages();
    if (chatId) {
      return messages.filter(msg => msg.telegramChatId === chatId);
    }
    return messages;
  }

  async getRecentMessages(chatId: string, limit: number = 50): Promise<Message[]> {
    const messages = await this.readJsonFile(this.messagesFile, []);
    return messages
      .filter(msg => msg.telegramChatId === chatId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
      .reverse(); // Return in chronological order
  }

  // Chat methods
  async createChat(insertChat: InsertChat): Promise<Chat> {
    const chats = await this.getChats();
    const id = randomUUID();
    const chat: Chat = {
      ...insertChat,
      id,
      isActive: insertChat.isActive ?? true,
      lastActivity: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    chats.push(chat);
    await this.saveChats(chats);
    return chat;
  }

  async getChats(): Promise<Chat[]> {
    return await this.readJsonFile(this.chatsFile, []);
  }

  async getChat(telegramChatId: string): Promise<Chat | null> {
    const chats = await this.getChats();
    return chats.find(chat => chat.telegramChatId === telegramChatId) || null;
  }

  async updateChat(telegramChatId: string, updates: Partial<Chat>): Promise<Chat | null> {
    const chats = await this.getChats();
    const chatIndex = chats.findIndex(chat => chat.telegramChatId === telegramChatId);

    if (chatIndex === -1) {
      return null;
    }

    const updatedChat: Chat = { ...chats[chatIndex], ...updates };
    chats[chatIndex] = updatedChat;
    await this.saveChats(chats);
    return updatedChat;
  }

  // Web message methods
  async createWebMessage(insertWebMessage: InsertWebMessage): Promise<WebMessage> {
    const webMessages = await this.getWebMessages();
    const id = randomUUID();
    const webMessage: WebMessage = {
      ...insertWebMessage,
      id,
      sent: insertWebMessage.sent ?? false,
      sentAt: insertWebMessage.sentAt || null,
      createdAt: new Date().toISOString()
    };
    webMessages.push(webMessage);
    await this.saveWebMessages(webMessages);
    return webMessage;
  }

  async getPendingWebMessages(): Promise<WebMessage[]> {
    const webMessages = await this.getWebMessages();
    return webMessages.filter(msg => !msg.sent);
  }

  async markWebMessageSent(id: string): Promise<WebMessage | null> {
    const webMessages = await this.getWebMessages();
    const msgIndex = webMessages.findIndex(msg => msg.id === id);

    if (msgIndex === -1) {
      return null;
    }

    const updatedMsg: WebMessage = { 
      ...webMessages[msgIndex], 
      sent: true, 
      sentAt: new Date().toISOString() 
    };
    webMessages[msgIndex] = updatedMsg;
    await this.saveWebMessages(webMessages);
    return updatedMsg;
  }
}

export const storage = new FileStorage();