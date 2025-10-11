import { type User, type InsertUser, type BotUser, type InsertBotUser, type AdTask, type InsertAdTask, type AdSubscription, type InsertAdSubscription, type PenaltyCheck, type InsertPenaltyCheck, type Message, type InsertMessage, type Chat, type InsertChat, type WebMessage, type InsertWebMessage, type ReactionSubmission, type InsertReactionSubmission } from "@shared/schema";
import { randomUUID } from "crypto";
import { promises as fs } from "fs";
import { join } from "path";
import { notifyAdminTaskCreated, notifyAdminClanCreated, notifyAdminClanDeleted } from "./notifications";
import { territories, warSessions } from "@shared/schema";
import { eq, and, desc, or, isNull, lt, gte, lte, isNotNull } from "drizzle-orm";


// Simple log function
function log(message: string) {
  console.log(`[${new Date().toISOString()}] ${message}`);
}

// Safe number parsing to handle scientific notation and invalid values
function safeParseInt(value: string | null | undefined, defaultValue: number = 0): number {
  if (!value) return defaultValue;

  // Handle scientific notation by using parseFloat first, then Math.floor
  const floatValue = parseFloat(value);
  if (isNaN(floatValue) || !isFinite(floatValue)) {
    return defaultValue;
  }

  return Math.floor(floatValue);
}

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
  getUserArmyHamsters(userId: string): Promise<string | null>;
  addUserArmyHamsters(userId: string, amount: number): Promise<void>;
  getBotUserByReferralCode(code: string): Promise<BotUser | null>;
  generateReferralCode(userId: string): Promise<string | null>;

  // Ad task methods
  createAdTask(task: InsertAdTask): Promise<AdTask>;
  getAdTasks(): Promise<AdTask[]>;
  getActiveAdTasks(): Promise<AdTask[]>;
  getAllAdTasks(): Promise<AdTask[]>;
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
  getPenaltyCheckByUserAndTask(userId: string, taskId: string): Promise<PenaltyCheck | null>;

  // Message methods
  getMessages(): Promise<Message[]>;
  getAllMessages(): Promise<Message[]>;
  getMessage(id: string): Promise<Message | undefined>;
  getMessagesByChat(telegramChatId: string): Promise<Message[]>;
  getRecentMessages(telegramChatId: string, limit?: number): Promise<Message[]>;
  createMessage(message: InsertMessage): Promise<Message>;

  // Chat methods
  createChat(chat: InsertChat): Promise<Chat>;
  getChats(): Promise<Chat[]>;
  getChat(telegramChatId: string): Promise<Chat | null>;
  updateChat(telegramChatId: string, updates: Partial<Chat>): Promise<Chat | null>;

  // Chat settings methods
  getChatSettings(chatId: string): Promise<any | null>;
  updateChatSettings(chatId: string, settings: any): Promise<any | null>;

  // Web message methods
  createWebMessage(webMessage: InsertWebMessage): Promise<WebMessage>;
  getPendingWebMessages(): Promise<WebMessage[]>;
  getUnprocessedWebMessages(): Promise<WebMessage[]>;
  markWebMessageAsProcessed(id: string, success?: boolean): Promise<WebMessage | null>;
  markWebMessageSent(id: string): Promise<WebMessage | null>;
  getUserAdTasks(userId: string): Promise<AdTask[]>;

  // Reaction submission methods
  createReactionSubmission(submission: InsertReactionSubmission): Promise<ReactionSubmission>;
  getReactionSubmission(id: string): Promise<ReactionSubmission | null>;
  getReactionSubmissionsByTask(taskId: string): Promise<ReactionSubmission[]>;
  getReactionSubmissionsByUser(userId: string): Promise<ReactionSubmission[]>;
  getPendingReactionSubmissions(): Promise<ReactionSubmission[]>;
  getAppealedReactionSubmissions(): Promise<ReactionSubmission[]>;
  updateReactionSubmission(id: string, updates: Partial<ReactionSubmission>): Promise<ReactionSubmission | null>;

  // Reaction task methods
  createReactionTask(task: any): Promise<any>;
  getReactionTask(id: string): Promise<any | null>;
  updateReactionTask(id: string, updates: any): Promise<any | null>;
  getPendingReactionTasks(excludeUserId?: string): Promise<any[]>;

  // Reaction proof methods
  createReactionProof(proof: any): Promise<any>;
  getReactionProof(id: string): Promise<any | null>;
  updateReactionProof(id: string, updates: any): Promise<any | null>;
  hasReactionProofForUser(userId: string, taskId: string): Promise<boolean>;

  // Auto-compensation methods
  createAutoCompensation(compensation: any): Promise<any>;
  getPendingAutoCompensations(): Promise<any[]>;
  updateAutoCompensation(id: string, updates: any): Promise<any | null>;
  getReactionProofByUserAndTask(userId: string, taskId: string): Promise<any>;
  getAppealedReactionProofs(): Promise<ReactionSubmission[]>;

  // Clan methods
  createClan(clanData: any): Promise<any>;
  getClan(clanId: string): Promise<any | null>;
  getClanByName(name: string): Promise<any | null>;
  updateClan(clanId: string, updates: any): Promise<any | null>;
  deleteClan(clanId: string, deletedById?: string): Promise<boolean>;
  getUserClan(userId: string): Promise<any | null>;
  createClanMembership(membershipData: any): Promise<any>;
  getClanMembers(clanId: string): Promise<any[]>;
  getClanMembersCount(clanId: string): Promise<number>;
  removeClanMember(userId: string): Promise<boolean>;
  createClanBonus(bonusData: any): Promise<any>;
  addToTreasury(clanId: string, amount: number): Promise<any | null>;
  getAllClans(): Promise<any[]>;
  getClansByArmyHamsters(): Promise<any[]>;

  // Clan join request methods
  createClanJoinRequest(requestData: any): Promise<any>;
  getClanJoinRequests(clanId: string): Promise<any[]>;
  getUserClanJoinRequest(userId: string, clanId: string): Promise<any | null>;
  updateClanJoinRequest(requestId: string, updates: any): Promise<any | null>;
  isUserClanAdmin(userId: string, clanId: string): Promise<boolean>;
  setClanDeputy(clanId: string, deputyId: string | null): Promise<any | null>;

  // Chat mute methods
  createChatMute(muteData: any): Promise<any>;
  getActiveMute(chatId: string, userId: string): Promise<any | null>;
  deactivateMute(muteId: string): Promise<any | null>;
  getExpiredMutes(): Promise<any[]>;

  // Chat admin methods
  createChatAdmin(adminData: any): Promise<any>;
  getChatAdmin(chatId: string, userId: string): Promise<any | null>;
  removeChatAdmin(chatId: string, userId: string): Promise<any | null>;
  isChatAdmin(chatId: string, userId: string): Promise<boolean>;
  getAllChatAdmins(chatId: string): Promise<any[]>;

  // Custom role methods
  createCustomRole(roleData: any): Promise<any>;
  getCustomRole(roleId: string): Promise<any | null>;
  getCustomRoleByName(chatId: string, name: string): Promise<any | null>;
  updateCustomRole(roleId: string, updates: any): Promise<any | null>;
  deleteCustomRole(roleId: string): Promise<boolean>;
  getChatCustomRoles(chatId: string): Promise<any[]>;

  // Role assignment methods
  assignRole(assignmentData: any): Promise<any>;
  removeRoleAssignment(chatId: string, userId: string, roleId: string): Promise<any | null>;
  getUserRoles(chatId: string, userId: string): Promise<any[]>;
  getRoleAssignments(roleId: string): Promise<any[]>;
  hasRole(chatId: string, userId: string, roleName: string): Promise<boolean>;
  getUserPermissions(chatId: string, userId: string): Promise<string[]>;

  // Territory methods
  createTerritory(territory: any): Promise<any>; // Assuming NewTerritory is an alias for any here
  getUserTerritory(userId: string): Promise<any | null>; // Assuming Territory is an alias for any here
  getTerritoriesInArea(minX: number, maxX: number, minY: number, maxY: number): Promise<any[]>; // Assuming Territory[] is an alias for any[] here

  // War session methods
  getWarSession(userId: string): Promise<any | null>; // Assuming WarSession is an alias for any here
  createWarSession(session: any): Promise<any>; // Assuming NewWarSession is an alias for any here
  updateWarSession(userId: string, x: number, y: number): Promise<void>;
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
  private reactionSubmissionsFile: string;
  private territoriesFile: string; // File for territories
  private warSessionsFile: string; // File for war sessions

  private users: User[] = [];
  private botUsers: BotUser[] = [];
  private adTasks: AdTask[] = [];
  private adSubscriptions: AdSubscription[] = [];
  private penaltyChecks: PenaltyCheck[] = [];
  private messages: Message[] = [];
  private chats: Chat[] = [];
  private webMessages: any[] = [];
  private reactionSubmissions: ReactionSubmission[] = [];
  private autoCompensations: any[] = []; // Note: This seems to be used for auto-compensation and potentially web messages

  // Initialize clan arrays
  clans: any[] = [];
  clanMemberships: any[] = [];
  clanBonuses: any[] = [];
  clanJoinRequests: any[] = [];
  chatSettings: any[] = [];

  // Initialize custom role arrays
  customRoles: any[] = [];
  roleAssignments: any[] = [];

  // Initialize territory and war session arrays
  territories: any[] = [];
  warSessions: any[] = [];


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
    this.reactionSubmissionsFile = join(this.dataDir, 'reaction_submissions.json');
    this.territoriesFile = join(this.dataDir, 'territories.json'); // Path for territories file
    this.warSessionsFile = join(this.dataDir, 'war_sessions.json'); // Path for war sessions file
    this.ensureDataDirectory();
    this.initializeData(); // Initialize and load data from files
  }

  private async ensureDataDirectory(): Promise<void> {
    try {
      await fs.mkdir(this.dataDir, { recursive: true });
    } catch (error) {
      console.error('Error creating data directory:', error);
    }
  }

  private async loadData(): Promise<void> {
    this.users = await this.readJsonFile<User[]>(this.usersFile, []);
    this.botUsers = await this.readJsonFile<BotUser[]>(this.botUsersFile, []);
    this.adTasks = await this.readJsonFile<AdTask[]>(this.adTasksFile, []);
    this.adSubscriptions = await this.readJsonFile<AdSubscription[]>(this.adSubscriptionsFile, []);
    this.penaltyChecks = await this.readJsonFile<PenaltyCheck[]>(this.penaltyChecksFile, []);
    this.messages = await this.readJsonFile<Message[]>(this.messagesFile, []);
    this.chats = await this.readJsonFile<Chat[]>(this.chatsFile, []);
    this.webMessages = await this.readJsonFile<any[]>(this.webMessagesFile, []);
    this.reactionSubmissions = await this.readJsonFile<ReactionSubmission[]>(this.reactionSubmissionsFile, []);
    this.clans = await this.readJsonFile<any[]>(join(this.dataDir, 'clans.json'), []);
    this.clanMemberships = await this.readJsonFile<any[]>(join(this.dataDir, 'clan_memberships.json'), []);
    this.clanBonuses = await this.readJsonFile<any[]>(join(this.dataDir, 'clan_bonuses.json'), []);
    this.clanJoinRequests = await this.readJsonFile<any[]>(join(this.dataDir, 'clan_join_requests.json'), []);
    this.chatSettings = await this.readJsonFile<any[]>(join(this.dataDir, 'chat_settings.json'), []);
    this.customRoles = await this.readJsonFile<any[]>(join(this.dataDir, 'custom_roles.json'), []);
    this.roleAssignments = await this.readJsonFile<any[]>(join(this.dataDir, 'role_assignments.json'), []);
    this.territories = await this.readJsonFile<any[]>(this.territoriesFile, []); // Load territories
    this.warSessions = await this.readJsonFile<any[]>(this.warSessionsFile, []); // Load war sessions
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
    return this.users;
  }

  private async saveUsers(users: User[]): Promise<void> {
    this.users = users;
    await this.writeJsonFile(this.usersFile, users);
  }

  async getBotUsers(): Promise<BotUser[]> {
    return this.botUsers;
  }

  private async saveBotUsers(botUsers: BotUser[]): Promise<void> {
    this.botUsers = botUsers;
    await this.writeJsonFile(this.botUsersFile, botUsers);
  }

  async getAdTasks(): Promise<AdTask[]> {
    return this.adTasks;
  }

  // Get all ad tasks (including inactive)
  async getAllAdTasks(): Promise<AdTask[]> {
    return this.adTasks;
  }


  private async saveAdTasks(adTasks: AdTask[]): Promise<void> {
    this.adTasks = adTasks;
    await this.writeJsonFile(this.adTasksFile, adTasks);
  }

  private async getAdSubscriptions(): Promise<AdSubscription[]> {
    return this.adSubscriptions;
  }

  private async saveAdSubscriptions(adSubscriptions: AdSubscription[]): Promise<void> {
    this.adSubscriptions = adSubscriptions;
    await this.writeJsonFile(this.adSubscriptionsFile, adSubscriptions);
  }

  private async getPenaltyChecks(): Promise<PenaltyCheck[]> {
    return this.penaltyChecks;
  }

  private async savePenaltyChecks(penaltyChecks: PenaltyCheck[]): Promise<void> {
    this.penaltyChecks = penaltyChecks;
    await this.writeJsonFile(this.penaltyChecksFile, penaltyChecks);
  }

  async getMessages(): Promise<Message[]> {
    return this.messages;
  }

  async getAllMessages(): Promise<Message[]> {
    return this.messages;
  }

  private async saveMessages(messages: Message[]): Promise<void> {
    this.messages = messages;
    await this.writeJsonFile(this.messagesFile, messages);
  }

  async getChats(): Promise<Chat[]> {
    return this.chats;
  }

  private async saveChats(chats: Chat[]): Promise<void> {
    this.chats = chats;
    await this.writeJsonFile(this.chatsFile, chats);
  }

  private async getWebMessages(): Promise<WebMessage[]> {
    return this.webMessages;
  }

  private async saveWebMessages(webMessages: WebMessage[]): Promise<void> {
    this.webMessages = webMessages;
    await this.writeJsonFile(this.webMessagesFile, webMessages);
  }

  private async getReactionSubmissions(): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions;
  }

  private async saveReactionSubmissions(reactionSubmissions: ReactionSubmission[]): Promise<void> {
    this.reactionSubmissions = reactionSubmissions;
    await this.writeJsonFile(this.reactionSubmissionsFile, reactionSubmissions);
  }

  async getUser(id: string): Promise<User | undefined> {
    return this.users.find(user => user.id === id);
  }

  async getUserByUsername(username: string): Promise<User | undefined> {
    return this.users.find(user => user.username === username);
  }

  async createUser(insertUser: InsertUser): Promise<User> {
    const id = randomUUID();
    const user: User = { ...insertUser, id };
    this.users.push(user);
    await this.saveUsers(this.users);
    return user;
  }

  async getBotUser(id: string): Promise<BotUser | undefined> {
    return this.botUsers.find(user => user.id === id);
  }

  async getBotUserByTelegramId(telegramId: string): Promise<BotUser | undefined> {
    return this.botUsers.find(user => user.telegramId === telegramId);
  }

  async getBotUsersByTelegramId(telegramId: string): Promise<BotUser[]> {
    return this.botUsers.filter(user => user.telegramId === telegramId);
  }

  async getBotUserByNickname(nickname: string): Promise<BotUser | undefined> {
    return this.botUsers.find(user => user.nickname === nickname);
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
      registrationStep: insertBotUser.registrationStep ?? "none",
      hamsters: insertBotUser.hamsters ?? "0", // Initialize hamsters
      referralCode: null, // Initialize referral code
      referredBy: insertBotUser.referredBy ?? null, // Properly set referredBy
      lastBonusClaim: insertBotUser.lastBonusClaim ?? null, // Fix undefined issue
      armyHamsters: insertBotUser.armyHamsters ?? "0" // Initialize armyHamsters
    };
    this.botUsers.push(botUser);
    await this.saveBotUsers(this.botUsers);
    return botUser;
  }

  async updateBotUser(id: string, updates: Partial<BotUser>): Promise<BotUser | undefined> {
    const userIndex = this.botUsers.findIndex(user => user.id === id);

    if (userIndex === -1) {
      return undefined;
    }

    const updatedUser: BotUser = { ...this.botUsers[userIndex], ...updates };
    this.botUsers[userIndex] = updatedUser;
    await this.saveBotUsers(this.botUsers);
    return updatedUser;
  }

  async deleteBotUser(id: string): Promise<boolean> {
    const initialLength = this.botUsers.length;
    const filteredUsers = this.botUsers.filter(user => user.id !== id);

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

      const currentHamsters = safeParseInt(user.hamsters);
      const newAmount = currentHamsters + amount;

      const updatedUser = await this.updateBotUser(userId, { hamsters: newAmount.toString() });
      return updatedUser || null;
    } catch (error) {
      console.error('Error adding hamsters:', error);
      return null;
    }
  }

  async getUserArmyHamsters(userId: string): Promise<string | null> {
    const user = await this.getBotUser(userId);
    return user?.armyHamsters || '0';
  }

  async addUserArmyHamsters(userId: string, amount: number): Promise<void> {
    const user = await this.getBotUser(userId);
    if (user) {
      const currentAmount = safeParseInt(user.armyHamsters);
      const newAmount = Math.max(0, currentAmount + amount);
      await this.updateBotUser(userId, { armyHamsters: newAmount.toString() });
    }
  }

  async getBotUserByReferralCode(code: string): Promise<BotUser | null> {
    const user = this.botUsers.find(u => u.referralCode === code);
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
    const id = randomUUID();
    const adTask: AdTask = { 
      ...insertAdTask, 
      id,
      subscribersGot: insertAdTask.subscribersGot || "0",
      rewardPerSubscriber: insertAdTask.rewardPerSubscriber || "600",
      isActive: insertAdTask.isActive ?? true,
      postMessage: insertAdTask.postMessage ?? null, // Fix undefined issue
      channelId: insertAdTask.channelId ?? null,
      messageId: insertAdTask.messageId ?? null,
      reactionType: insertAdTask.reactionType ?? null,
      reactionPhoto: insertAdTask.reactionPhoto ?? null
    };
    this.adTasks.push(adTask);
    await this.saveAdTasks(this.adTasks);

    // Notify admin about new task creation
    try {
      const creator = await this.getBotUser(insertAdTask.creatorId);
      if (creator) {
        await notifyAdminTaskCreated(
          creator.nickname, 
          insertAdTask.creatorId, 
          insertAdTask.type, 
          insertAdTask.title, 
          insertAdTask.totalAmount
        );
      }
    } catch (error) {
      console.error('Error notifying admin about task creation:', error);
    }

    return adTask;
  }

  async getActiveAdTasks(): Promise<AdTask[]> {
    return this.adTasks.filter(task => task.isActive && safeParseInt(task.remainingAmount) > 0);
  }

  async getAdTask(id: string): Promise<AdTask | null> {
    return this.adTasks.find(task => task.id === id) || null;
  }

  async updateAdTask(id: string, updates: Partial<AdTask>): Promise<AdTask | null> {
    const taskIndex = this.adTasks.findIndex(task => task.id === id);

    if (taskIndex === -1) {
      return null;
    }

    const updatedTask: AdTask = { ...this.adTasks[taskIndex], ...updates };
    this.adTasks[taskIndex] = updatedTask;
    await this.saveAdTasks(this.adTasks);
    return updatedTask;
  }

  async deleteAdTask(id: string): Promise<boolean> {
    const initialLength = this.adTasks.length;
    const filteredTasks = this.adTasks.filter(task => task.id !== id);

    if (filteredTasks.length === initialLength) {
      return false;
    }

    await this.saveAdTasks(filteredTasks);
    return true;
  }



  async createAdSubscription(insertAdSubscription: InsertAdSubscription): Promise<AdSubscription> {
    const id = randomUUID();
    const adSubscription: AdSubscription = { 
      ...insertAdSubscription, 
      id,
      subscribed: insertAdSubscription.subscribed ?? false,
      rewardClaimed: insertAdSubscription.rewardClaimed ?? false,
      subscribedAt: insertAdSubscription.subscribedAt || null
    };
    this.adSubscriptions.push(adSubscription);
    await this.saveAdSubscriptions(this.adSubscriptions);
    return adSubscription;
  }

  async getAdSubscription(userId: string, taskId: string): Promise<AdSubscription | null> {
    return this.adSubscriptions.find(sub => sub.userId === userId && sub.taskId === taskId) || null;
  }

  async updateAdSubscription(id: string, updates: Partial<AdSubscription>): Promise<AdSubscription | null> {
    const subIndex = this.adSubscriptions.findIndex(sub => sub.id === id);

    if (subIndex === -1) {
      return null;
    }

    const updatedSub: AdSubscription = { ...this.adSubscriptions[subIndex], ...updates };
    this.adSubscriptions[subIndex] = updatedSub;
    await this.saveAdSubscriptions(this.adSubscriptions);
    return updatedSub;
  }

  async getUserAdSubscriptions(userId: string): Promise<AdSubscription[]> {
    return this.adSubscriptions.filter(sub => sub.userId === userId);
  }

  async createPenaltyCheck(insertPenaltyCheck: InsertPenaltyCheck): Promise<PenaltyCheck> {
    const id = randomUUID();
    const penaltyCheck: PenaltyCheck = {
      ...insertPenaltyCheck,
      id,
      checked: insertPenaltyCheck.checked ?? false,
      penaltyApplied: insertPenaltyCheck.penaltyApplied ?? false,
      secondChanceOffered: insertPenaltyCheck.secondChanceOffered ?? false,
      secondChanceUsed: insertPenaltyCheck.secondChanceUsed ?? false,
      createdAt: new Date().toISOString()
    };
    this.penaltyChecks.push(penaltyCheck);
    await this.savePenaltyChecks(this.penaltyChecks);
    return penaltyCheck;
  }

  async getPendingPenaltyChecks(): Promise<PenaltyCheck[]> {
    return this.penaltyChecks.filter(check => !check.checked);
  }

  async updatePenaltyCheck(id: string, updates: Partial<PenaltyCheck>): Promise<PenaltyCheck | null> {
    const checkIndex = this.penaltyChecks.findIndex(check => check.id === id);

    if (checkIndex === -1) {
      return null;
    }

    const updatedCheck: PenaltyCheck = { ...this.penaltyChecks[checkIndex], ...updates };
    this.penaltyChecks[checkIndex] = updatedCheck;
    await this.savePenaltyChecks(this.penaltyChecks);
    return updatedCheck;
  }

  async getPenaltyCheckByUserAndTask(userId: string, taskId: string): Promise<PenaltyCheck | null> {
    return this.penaltyChecks.find(check => check.userId === userId && check.taskId === taskId) || null;
  }

  // Message methods
  async createMessage(insertMessage: InsertMessage): Promise<Message> {
    const id = randomUUID();
    const message: Message = {
      ...insertMessage,
      id,
      messageText: insertMessage.messageText ?? null,
      userName: insertMessage.userName ?? null,
      messageType: insertMessage.messageType ?? "text",
      isFromBot: insertMessage.isFromBot ?? false,
      createdAt: new Date().toISOString()
    };
    this.messages.push(message);
    await this.saveMessages(this.messages);
    return message;
  }

  async getMessagesByChat(telegramChatId: string): Promise<Message[]> {
    return this.messages.filter(msg => msg.telegramChatId === telegramChatId);
  }

  async getMessage(id: string): Promise<Message | undefined> {
    return this.messages.find(msg => msg.id === id);
  }

  async getRecentMessages(telegramChatId: string, limit: number = 50): Promise<Message[]> {
    return this.messages
      .filter(msg => msg.telegramChatId === telegramChatId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .slice(0, limit)
      .reverse(); // Return in chronological order
  }

  // Chat methods
  async createChat(insertChat: InsertChat): Promise<Chat> {
    const id = randomUUID();
    const chat: Chat = {
      ...insertChat,
      id,
      chatTitle: insertChat.chatTitle ?? null,
      isActive: insertChat.isActive ?? true,
      antiSpamEnabled: insertChat.antiSpamEnabled ?? true,
      lastActivity: new Date().toISOString(),
      createdAt: new Date().toISOString()
    };
    this.chats.push(chat);
    await this.saveChats(this.chats);
    return chat;
  }

  async getChat(telegramChatId: string): Promise<Chat | null> {
    return this.chats.find(chat => chat.telegramChatId === telegramChatId) || null;
  }

  async updateChat(telegramChatId: string, updates: Partial<Chat>): Promise<Chat | null> {
    const chatIndex = this.chats.findIndex(chat => chat.telegramChatId === telegramChatId);

    if (chatIndex === -1) {
      return null;
    }

    const updatedChat: Chat = { ...this.chats[chatIndex], ...updates };
    this.chats[chatIndex] = updatedChat;
    await this.saveChats(this.chats);
    return updatedChat;
  }

  // Web message methods
  async createWebMessage(insertWebMessage: InsertWebMessage): Promise<WebMessage> {
    const id = randomUUID();
    const webMessage: WebMessage = {
      ...insertWebMessage,
      id,
      targetUserId: insertWebMessage.targetUserId ?? null,
      sent: insertWebMessage.sent ?? false,
      sentAt: insertWebMessage.sentAt || null,
      createdAt: new Date().toISOString()
    };
    this.webMessages.push(webMessage);
    await this.saveWebMessages(this.webMessages);
    return webMessage;
  }

  async getPendingWebMessages(): Promise<WebMessage[]> {
    return this.webMessages.filter(msg => !msg.sent);
  }

  async getUnprocessedWebMessages(): Promise<WebMessage[]> {
    return this.webMessages.filter(msg => !msg.sent);
  }

  async markWebMessageAsProcessed(id: string, success: boolean = true): Promise<WebMessage | null> {
    const msgIndex = this.webMessages.findIndex(msg => msg.id === id);

    if (msgIndex === -1) {
      return null;
    }

    const updatedMsg: WebMessage = { 
      ...this.webMessages[msgIndex], 
      sent: success, 
      sentAt: success ? new Date().toISOString() : null
    };
    this.webMessages[msgIndex] = updatedMsg;
    await this.saveWebMessages(this.webMessages);
    return updatedMsg;
  }

  async markWebMessageSent(id: string): Promise<WebMessage | null> {
    const msgIndex = this.webMessages.findIndex(msg => msg.id === id);

    if (msgIndex === -1) {
      return null;
    }

    const updatedMsg: WebMessage = { 
      ...this.webMessages[msgIndex], 
      sent: true, 
      sentAt: new Date().toISOString() 
    };
    this.webMessages[msgIndex] = updatedMsg;
    await this.saveWebMessages(this.webMessages);
    return updatedMsg;
  }

  async getUserAdTasks(userId: string): Promise<AdTask[]> {
    return this.adTasks.filter(task => task.creatorId === userId);
  }

  async createReactionSubmission(insertReactionSubmission: InsertReactionSubmission): Promise<ReactionSubmission> {
    const id = randomUUID();
    const reactionSubmission: ReactionSubmission = {
      ...insertReactionSubmission,
      id,
      status: insertReactionSubmission.status || "pending",
      submittedAt: new Date().toISOString(),
      reviewedAt: insertReactionSubmission.reviewedAt || null,
      appealedAt: insertReactionSubmission.appealedAt || null,
      reviewNote: insertReactionSubmission.reviewNote || null
    };
    this.reactionSubmissions.push(reactionSubmission);
    await this.saveReactionSubmissions(this.reactionSubmissions);
    return reactionSubmission;
  }

  async getReactionSubmission(id: string): Promise<ReactionSubmission | null> {
    return this.reactionSubmissions.find(sub => sub.id === id) || null;
  }

  async getReactionSubmissionsByTask(taskId: string): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions.filter(sub => sub.taskId === taskId);
  }

  async getReactionSubmissionsByUser(userId: string): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions.filter(sub => sub.userId === userId);
  }

  async getPendingReactionSubmissions(): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions.filter(sub => sub.status === "pending");
  }

  async getAppealedReactionSubmissions(): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions.filter(sub => sub.status === "appealed");
  }

  async updateReactionSubmission(id: string, updates: Partial<ReactionSubmission>): Promise<ReactionSubmission | null> {
    const subIndex = this.reactionSubmissions.findIndex(sub => sub.id === id);

    if (subIndex === -1) {
      return null;
    }

    const updatedSub: ReactionSubmission = { ...this.reactionSubmissions[subIndex], ...updates };
    this.reactionSubmissions[subIndex] = updatedSub;
    await this.saveReactionSubmissions(this.reactionSubmissions);
    return updatedSub;
  }

  // Reaction task methods
  async createReactionTask(task: any): Promise<any> {
    const id = randomUUID();
    const reactionTask = {
      ...task,
      id,
      createdAt: task.createdAt || new Date().toISOString()
    };

    // Store reaction tasks as ad tasks with special type
    const adTask: AdTask = {
      id,
      creatorId: task.creatorId,
      type: 'reaction',
      title: `Реакция на ${task.messageLink ? 'сообщение' : 'фото'}`,
      link: task.messageLink || '',
      totalAmount: task.totalCost || '0',
      subscribersNeeded: task.reactionsNeeded || '0',
      subscribersGot: task.reactionsGot || '0',
      rewardPerSubscriber: task.pricePerReaction || '600',
      remainingAmount: task.totalCost || '0',
      isActive: task.status === 'active',
      createdAt: new Date().toISOString(),
      channelId: task.photoFileId || task.channelName || null,
      messageId: task.messageId || null,
      postMessage: task.messageLink || null,
      reactionType: null,
      reactionPhoto: null
    };

    this.adTasks.push(adTask);
    await this.saveAdTasks(this.adTasks);

    // Notify admin about new reaction task creation
    try {
      const creator = await this.getBotUser(task.creatorId);
      if (creator) {
        await notifyAdminTaskCreated(
          creator.nickname, 
          task.creatorId, 
          'reaction', 
          adTask.title, 
          adTask.totalAmount
        );
      }
    } catch (error) {
      console.error('Error notifying admin about reaction task creation:', error);
    }

    return reactionTask;
  }

  async getReactionTask(id: string): Promise<any | null> {
    const task = this.adTasks.find(task => task.id === id && task.type === 'reaction');
    if (!task) return null;

    return {
      id: task.id,
      creatorId: task.creatorId,
      type: task.channelId ? 2 : 1, // 1 for any reaction, 2 for photo reaction
      photoFileId: task.channelId,
      pricePerReaction: task.rewardPerSubscriber,
      reactionsNeeded: task.subscribersNeeded,
      reactionsGot: task.subscribersGot,
      totalCost: task.remainingAmount,
      status: task.isActive ? 'active' : 'inactive',
      title: task.title,
      createdAt: task.createdAt
    };
  }

  async updateReactionTask(id: string, updates: any): Promise<any | null> {
    const taskIndex = this.adTasks.findIndex(task => task.id === id && task.type === 'reaction');
    if (taskIndex === -1) return null;

    const updatedAdTask = {
      ...this.adTasks[taskIndex],
      subscribersGot: updates.reactionsGot || this.adTasks[taskIndex].subscribersGot,
      isActive: updates.status !== 'completed'
    };

    this.adTasks[taskIndex] = updatedAdTask;
    await this.saveAdTasks(this.adTasks);

    return this.getReactionTask(id);
  }

  async getPendingReactionTasks(excludeUserId?: string): Promise<any[]> {
    const reactionTasks = this.adTasks.filter(task => {
      const remainingReactions = safeParseInt(task.subscribersNeeded) - safeParseInt(task.subscribersGot);
      const hasRemainingBudget = safeParseInt(task.remainingAmount) > 0;

      return task.type === 'reaction' && 
        task.isActive && 
        remainingReactions > 0 &&
        hasRemainingBudget &&
        (!excludeUserId || task.creatorId !== excludeUserId);
    });

    return reactionTasks.map(task => ({
      id: task.id,
      creatorId: task.creatorId,
      type: task.channelId && !task.link ? 2 : 1, // 2 for photo, 1 for message link
      messageLink: task.link || task.postMessage,
      photoFileId: task.channelId && !task.link ? task.channelId : null,
      channelName: task.channelId,
      messageId: task.messageId,
      pricePerReaction: task.rewardPerSubscriber,
      reactionsNeeded: task.subscribersNeeded,
      reactionsGot: task.subscribersGot,
      totalCost: task.remainingAmount,
      status: 'active',
      title: task.title,
      createdAt: task.createdAt
    }));
  }

  // Reaction proof methods
  async createReactionProof(proof: any): Promise<any> {
    const id = randomUUID();
    const reactionProof = {
      ...proof,
      id,
      createdAt: proof.createdAt || new Date().toISOString()
    };

    // Store as reaction submission
    const submission: ReactionSubmission = {
      id,
      taskId: proof.taskId,
      userId: proof.userId,
      proofPhoto: proof.proofPhotoId,
      status: proof.status || 'pending',
      submittedAt: new Date().toISOString(),
      reviewedAt: null,
      appealedAt: null,
      reviewNote: null
    };

    this.reactionSubmissions.push(submission);
    await this.saveReactionSubmissions(this.reactionSubmissions);
    return reactionProof;
  }

  async getReactionProof(id: string): Promise<any | null> {
    const submission = this.reactionSubmissions.find(sub => sub.id === id);
    if (!submission) return null;

    return {
      id: submission.id,
      taskId: submission.taskId,
      userId: submission.userId,
      proofPhotoId: submission.proofPhoto,
      status: submission.status,
      createdAt: submission.submittedAt
    };
  }

  async updateReactionProof(id: string, updates: any): Promise<any | null> {
    const subIndex = this.reactionSubmissions.findIndex(sub => sub.id === id);
    if (subIndex === -1) return null;

    const updatedSub = {
      ...this.reactionSubmissions[subIndex],
      status: updates.status || this.reactionSubmissions[subIndex].status,
      reviewedAt: updates.status ? new Date().toISOString() : this.reactionSubmissions[subIndex].reviewedAt
    };

    this.reactionSubmissions[subIndex] = updatedSub;
    await this.saveReactionSubmissions(this.reactionSubmissions);

    return this.getReactionProof(id);
  }

  async hasReactionProofForUser(userId: string, taskId: string): Promise<boolean> {
    const submission = this.reactionSubmissions.find(sub => sub.userId === userId && sub.taskId === taskId);
    return !!submission;
  }

  // Auto-compensation methods (simplified stubs)
  async createAutoCompensation(compensation: any): Promise<any> {
    // This method seems to be a stub or placeholder.
    // Based on the overall structure, it's likely intended to save compensation data.
    // For now, returning the input as a placeholder.
    // In a real implementation, this would involve saving to a file or database.
    return compensation; 
  }

  async getPendingAutoCompensations(): Promise<any[]> {
    return []; // Stub implementation
  }

  async updateAutoCompensation(id: string, updates: any): Promise<any | null> {
    return null; // Stub implementation
  }

  async getReactionProofByUserAndTask(userId: string, taskId: string): Promise<any> {
    const submission = this.reactionSubmissions.find(sub => sub.userId === userId && sub.taskId === taskId);
    if (!submission) return null;

    return {
      id: submission.id,
      taskId: submission.taskId,
      userId: submission.userId,
      proofPhotoId: submission.proofPhoto,
      status: submission.status,
      createdAt: submission.submittedAt
    };
  }

  // Auto-compensation methods (re-implementation based on likely intent)
  async createAutoCompensation(compensation: any): Promise<any> {
    const id = randomUUID();
    const autoCompensation = {
      ...compensation,
      id,
      processed: compensation.processed || false,
      createdAt: compensation.createdAt || new Date().toISOString()
    };

    // Store in web messages for now (we can create a separate file if needed)
    this.webMessages.push(autoCompensation);
    await this.saveWebMessages(this.webMessages);
    return autoCompensation;
  }

  async getPendingAutoCompensations(): Promise<any[]> {
    return this.webMessages.filter(msg => 
      msg.proofId && !msg.processed && msg.scheduledFor
    );
  }

  async updateAutoCompensation(id: string, updates: any): Promise<any | null> {
    const compIndex = this.webMessages.findIndex(comp => comp.id === id);
    if (compIndex === -1) return null;

    const updatedComp = { ...this.webMessages[compIndex], ...updates };
    this.webMessages[compIndex] = updatedComp;
    await this.saveWebMessages(this.webMessages);
    return updatedComp;
  }

  async getAppealedReactionProofs(): Promise<ReactionSubmission[]> {
    return this.reactionSubmissions.filter(sub => sub.status === "appealed");
  }

  // Clan methods
  async createClan(clanData: any): Promise<any> {
    const clan = {
      id: randomUUID(),
      name: clanData.name,
      ownerId: clanData.ownerId,
      treasury: clanData.treasury || '0',
      maxMembers: clanData.maxMembers || '10',
      createdAt: new Date().toISOString(),
      armyHamsters: '0' // Initialize armyHamsters
    };
    this.clans.push(clan);
    await this.writeJsonFile(join(this.dataDir, 'clans.json'), this.clans);

    // Notify admin about clan creation
    try {
      const creator = await this.getBotUser(clanData.ownerId);
      await notifyAdminClanCreated(
        creator?.nickname || 'Unknown',
        creator?.telegramId || clanData.ownerId,
        clan.name
      );
    } catch (error) {
      console.log(`Failed to notify admin about clan creation: ${error}`);
    }

    return clan;
  }

  async getClan(clanId: string): Promise<any | null> {
    return this.clans.find(clan => clan.id === clanId);
  }

  async getClanByName(name: string): Promise<any | null> {
    return this.clans.find(clan => clan.name === name);
  }

  async updateClan(clanId: string, updates: any): Promise<any | null> {
    const clanIndex = this.clans.findIndex(clan => clan.id === clanId);
    if (clanIndex !== -1) {
      this.clans[clanIndex] = { ...this.clans[clanIndex], ...updates };
      await this.writeJsonFile(join(this.dataDir, 'clans.json'), this.clans);
      return this.clans[clanIndex];
    }
    return null;
  }

  async deleteClan(clanId: string, deletedById?: string): Promise<boolean> {
    const clanIndex = this.clans.findIndex(clan => clan.id === clanId);
    if (clanIndex !== -1) {
      const clan = this.clans[clanIndex];

      // Notify admin about clan deletion
      try {
        const deleter = deletedById ? await this.getBotUser(deletedById) : null;
        await notifyAdminClanDeleted(
          clan.name,
          clan.id,
          deleter?.nickname || 'System',
          deleter?.telegramId || 'system'
        );
      } catch (error) {
        console.log(`Failed to notify admin about clan deletion: ${error}`);
      }

      this.clans.splice(clanIndex, 1);
      // Удаляем всех участников клана
      this.clanMemberships = this.clanMemberships.filter(membership => membership.clanId !== clanId);
      await this.writeJsonFile(join(this.dataDir, 'clans.json'), this.clans);
      await this.writeJsonFile(join(this.dataDir, 'clan_memberships.json'), this.clanMemberships);
      return true;
    }
    return false;
  }

  async getUserClan(userId: string): Promise<any | null> {
    const membership = this.clanMemberships.find(m => m.userId === userId);
    if (membership) {
      return this.getClan(membership.clanId);
    }
    return null;
  }

  async createClanMembership(membershipData: any): Promise<any> {
    const membership = {
      id: randomUUID(),
      clanId: membershipData.clanId,
      userId: membershipData.userId,
      joinedAt: new Date().toISOString()
    };
    this.clanMemberships.push(membership);
    await this.writeJsonFile(join(this.dataDir, 'clan_memberships.json'), this.clanMemberships);
    return membership;
  }

  async getClanMembers(clanId: string): Promise<any[]> {
    return this.clanMemberships.filter(m => m.clanId === clanId);
  }

  async getClanMembersCount(clanId: string): Promise<number> {
    return this.clanMemberships.filter(m => m.clanId === clanId).length;
  }

  async removeClanMember(userId: string): Promise<boolean> {
    const membershipIndex = this.clanMemberships.findIndex(m => m.userId === userId);
    if (membershipIndex !== -1) {
      this.clanMemberships.splice(membershipIndex, 1);
      await this.writeJsonFile(join(this.dataDir, 'clan_memberships.json'), this.clanMemberships);
      return true;
    }
    return false;
  }

  async createClanBonus(bonusData: any): Promise<any> {
    const bonus = {
      id: randomUUID(),
      clanId: bonusData.clanId,
      userId: bonusData.userId,
      amount: bonusData.amount || '1000',
      claimedAt: new Date().toISOString()
    };
    this.clanBonuses.push(bonus);
    await this.writeJsonFile(join(this.dataDir, 'clan_bonuses.json'), this.clanBonuses);
    return bonus;
  }

  async addToTreasury(clanId: string, amount: number): Promise<any | null> {
    const clan = await this.getClan(clanId);
    if (clan) {
      const currentTreasury = safeParseInt(clan.treasury);
      const newTreasury = currentTreasury + amount;
      return this.updateClan(clanId, { treasury: newTreasury.toString() });
    }
    return null;
  }

  async getAllClans(): Promise<any[]> {
    return this.clans;
  }

  async getClansByArmyHamsters(): Promise<any[]> {
    // Implement clan sorting by army hamsters
    return this.clans?.sort((a, b) => safeParseInt(b.armyHamsters) - safeParseInt(a.armyHamsters)) || [];
  }

  // Clan join request methods
  async createClanJoinRequest(requestData: any): Promise<any> {
    const request = {
      id: randomUUID(),
      clanId: requestData.clanId,
      userId: requestData.userId,
      status: 'pending',
      requestedAt: new Date().toISOString()
    };
    this.clanJoinRequests.push(request);
    await this.writeJsonFile(join(this.dataDir, 'clan_join_requests.json'), this.clanJoinRequests);
    return request;
  }

  async getClanJoinRequests(clanId: string): Promise<any[]> {
    return this.clanJoinRequests.filter(req => req.clanId === clanId && req.status === 'pending');
  }

  async getUserClanJoinRequest(userId: string, clanId: string): Promise<any | null> {
    return this.clanJoinRequests.find(req => req.userId === userId && req.clanId === clanId && req.status === 'pending') || null;
  }

  async updateClanJoinRequest(requestId: string, updates: any): Promise<any | null> {
    const requestIndex = this.clanJoinRequests?.findIndex(req => req.id === requestId);
    if (requestIndex !== undefined && requestIndex >= 0 && this.clanJoinRequests) {
      this.clanJoinRequests[requestIndex] = { ...this.clanJoinRequests[requestIndex], ...updates };
      await this.save(); // Assuming save() writes all data files
      return this.clanJoinRequests[requestIndex];
    }
    return null;
  }

  async isUserClanAdmin(userId: string, clanId: string): Promise<boolean> {
    const clan = await this.getClan(clanId);
    return clan ? (clan.ownerId === userId || clan.deputyId === userId) : false;
  }

  async setClanDeputy(clanId: string, deputyId: string | null): Promise<any | null> {
    return this.updateClan(clanId, { deputyId });
  }

  // Chat mute functions
  async createChatMute(muteData: any): Promise<any> {
    const muteId = randomUUID();
    const mute = {
      id: muteId,
      ...muteData,
      createdAt: new Date().toISOString()
    };

    // Load existing mutes
    let chatMutes: any[] = [];
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_mutes.json'));
      chatMutes = Array.isArray(data) ? data : [];
    } catch (error) {
      chatMutes = [];
    }

    // Add new mute
    chatMutes.push(mute);
    await this.writeJsonFile(join(this.dataDir, 'chat_mutes.json'), chatMutes);

    return mute;
  }

  async getActiveMute(chatId: string, userId: string): Promise<any | null> {
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_mutes.json'));
      const chatMutes = Array.isArray(data) ? data : [];

      const now = new Date();
      const mute = chatMutes.find(
        m => m.chatId === chatId && 
             m.userId === userId && 
             m.isActive === true &&
             new Date(m.muteUntil) > now
      );

      return mute || null;
    } catch (error) {
      return null;
    }
  }

  async deactivateMute(muteId: string): Promise<any | null> {
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_mutes.json'));
      const chatMutes = Array.isArray(data) ? data : [];

      const muteIndex = chatMutes.findIndex(m => m.id === muteId);
      if (muteIndex === -1) {
        return null;
      }

      chatMutes[muteIndex].isActive = false;
      await this.writeJsonFile(join(this.dataDir, 'chat_mutes.json'), chatMutes);

      return chatMutes[muteIndex];
    } catch (error) {
      return null;
    }
  }

  async getExpiredMutes(): Promise<any[]> {
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_mutes.json'));
      const chatMutes = Array.isArray(data) ? data : [];

      const now = new Date();
      return chatMutes.filter(m => 
        m.isActive === true && 
        new Date(m.muteUntil) <= now
      );
    } catch (error) {
      return [];
    }
  }

  // Chat admin functions
  async createChatAdmin(adminData: any): Promise<any> {
    const adminId = randomUUID();
    const admin = {
      id: adminId,
      ...adminData,
      appointedAt: new Date().toISOString()
    };

    // Load existing chat admins
    let chatAdmins: any[] = [];
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_admins.json'));
      chatAdmins = Array.isArray(data) ? data : [];
    } catch (error) {
      chatAdmins = [];
    }

    // Add new admin
    chatAdmins.push(admin);
    await this.writeJsonFile(join(this.dataDir, 'chat_admins.json'), chatAdmins);

    return admin;
  }

  async getAllChatAdmins(chatId: string): Promise<any[]> {
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_admins.json'));
      const chatAdmins = Array.isArray(data) ? data : [];
      return chatAdmins.filter(admin => admin.chatId === chatId);
    } catch (error) {
      return [];
    }
  }

  async isChatAdmin(chatId: string, userId: string): Promise<boolean> {
    const chatAdmins = await this.getAllChatAdmins(chatId);
    return chatAdmins.some(admin => admin.userId === userId);
  }

  async getChatAdmin(chatId: string, userId: string): Promise<any | null> {
    const chatAdmins = await this.getAllChatAdmins(chatId);
    return chatAdmins.find(admin => admin.userId === userId) || null;
  }

  async removeChatAdmin(chatId: string, userId: string): Promise<any | null> {
    try {
      const data = await this.readJsonFile(join(this.dataDir, 'chat_admins.json'));
      let chatAdmins = Array.isArray(data) ? data : [];

      const adminIndex = chatAdmins.findIndex(admin => 
        admin.chatId === chatId && admin.userId === userId
      );

      if (adminIndex === -1) {
        return null;
      }

      const removedAdmin = chatAdmins.splice(adminIndex, 1)[0];
      await this.writeJsonFile(join(this.dataDir, 'chat_admins.json'), chatAdmins);

      return removedAdmin;
    } catch (error) {
      return null;
    }
  }

  // Chat settings methods
  async getChatSettings(chatId: string): Promise<any | null> {
    return this.chatSettings.find(settings => settings.chatId === chatId) || null;
  }

  async updateChatSettings(chatId: string, updates: any): Promise<any | null> {
    let settingsIndex = this.chatSettings.findIndex(settings => settings.chatId === chatId);

    if (settingsIndex === -1) {
      // Create new settings if not exists
      const newSettings = {
        id: randomUUID(),
        chatId: chatId,
        creatorHidden: false,
        fakeCreatorId: null,
        ...updates,
        updatedAt: new Date().toISOString()
      };
      this.chatSettings.push(newSettings);
      await this.writeJsonFile(join(this.dataDir, 'chat_settings.json'), this.chatSettings);
      return newSettings;
    } else {
      // Update existing settings
      this.chatSettings[settingsIndex] = {
        ...this.chatSettings[settingsIndex],
        ...updates,
        updatedAt: new Date().toISOString()
      };
      await this.writeJsonFile(join(this.dataDir, 'chat_settings.json'), this.chatSettings);
      return this.chatSettings[settingsIndex];
    }
  }

  // Custom role methods
  async createCustomRole(roleData: any): Promise<any> {
    const role = {
      id: randomUUID(),
      ...roleData,
      createdAt: new Date().toISOString()
    };
    this.customRoles.push(role);
    await this.writeJsonFile(join(this.dataDir, 'custom_roles.json'), this.customRoles);
    return role;
  }

  async getCustomRole(roleId: string): Promise<any | null> {
    return this.customRoles.find(role => role.id === roleId) || null;
  }

  async getCustomRoleByName(chatId: string, roleName: string): Promise<any | null> {
    return this.customRoles.find(role => 
      role.chatId === chatId && 
      role.name.toLowerCase() === roleName.toLowerCase()
    ) || null;
  }

  async deleteCustomRole(roleId: string): Promise<boolean> {
    const initialLength = this.customRoles.length;
    this.customRoles = this.customRoles.filter(role => role.id !== roleId);

    if (this.customRoles.length === initialLength) {
      return false; // Role not found
    }

    await this.writeJsonFile(join(this.dataDir, 'custom_roles.json'), this.customRoles);
    return true;
  }

  async deleteRoleAssignmentsByRole(roleId: string): Promise<void> {
    this.roleAssignments = this.roleAssignments.filter(assignment => assignment.roleId !== roleId);
    await this.writeJsonFile(join(this.dataDir, 'role_assignments.json'), this.roleAssignments);
  }

  // Removed duplicate getCustomRoleByName
  // async getCustomRoleByName(chatId: string, name: string): Promise<any | null> {
  //   return this.customRoles.find(role => role.chatId === chatId && role.name === name) || null;
  // }

  async updateCustomRole(roleId: string, updates: any): Promise<any | null> {
    const roleIndex = this.customRoles.findIndex(role => role.id === roleId);
    if (roleIndex === -1) return null;

    this.customRoles[roleIndex] = {
      ...this.customRoles[roleIndex],
      ...updates,
      updatedAt: new Date().toISOString()
    };
    await this.writeJsonFile(join(this.dataDir, 'custom_roles.json'), this.customRoles);
    return this.customRoles[roleIndex];
  }

  async deleteCustomRole(roleId: string): Promise<boolean> {
    const roleIndex = this.customRoles.findIndex(role => role.id === roleId);
    if (roleIndex === -1) return false;

    this.customRoles.splice(roleIndex, 1);
    // Also remove all assignments for this role
    this.roleAssignments = this.roleAssignments.filter(assignment => assignment.roleId !== roleId);

    await this.writeJsonFile(join(this.dataDir, 'custom_roles.json'), this.customRoles);
    await this.writeJsonFile(join(this.dataDir, 'role_assignments.json'), this.roleAssignments);
    return true;
  }

  async getChatCustomRoles(chatId: string): Promise<any[]> {
    return this.customRoles.filter(role => role.chatId === chatId);
  }

  // Role assignment methods
  async assignRole(assignmentData: any): Promise<any> {
    const assignment = {
      id: randomUUID(),
      ...assignmentData,
      createdAt: new Date().toISOString()
    };
    this.roleAssignments.push(assignment);
    await this.writeJsonFile(join(this.dataDir, 'role_assignments.json'), this.roleAssignments);
    return assignment;
  }

  async removeRoleAssignment(chatId: string, userId: string, roleId: string): Promise<any | null> {
    const assignmentIndex = this.roleAssignments.findIndex(
      assignment => assignment.chatId === chatId && assignment.userId === userId && assignment.roleId === roleId
    );
    if (assignmentIndex === -1) return null;

    const removedAssignment = this.roleAssignments.splice(assignmentIndex, 1)[0];
    await this.writeJsonFile(join(this.dataDir, 'role_assignments.json'), this.roleAssignments);
    return removedAssignment;
  }

  async getUserRoles(chatId: string, userId: string): Promise<any[]> {
    const userAssignments = this.roleAssignments.filter(
      assignment => assignment.chatId === chatId && assignment.userId === userId
    );

    const roles = [];
    for (const assignment of userAssignments) {
      const role = await this.getCustomRole(assignment.roleId);
      if (role) roles.push(role);
    }
    return roles;
  }

  async getRoleAssignments(roleId: string): Promise<any[]> {
    return this.roleAssignments.filter(assignment => assignment.roleId === roleId);
  }

  async getRoleAssignmentsByChat(chatId: string): Promise<any[]> {
    return this.roleAssignments.filter(assignment => assignment.chatId === chatId);
  }

  async getRoleAssignmentsByUser(userId: string, chatId: string): Promise<any[]> {
    return this.roleAssignments.filter(assignment => 
      assignment.userId === userId && assignment.chatId === chatId
    );
  }

  async hasRole(chatId: string, userId: string, roleName: string): Promise<boolean> {
    const userRoles = await this.getUserRoles(chatId, userId);
    return userRoles.some(role => role.name === roleName);
  }

  async getUserPermissions(chatId: string, userId: string): Promise<string[]> {
    const userRoles = await this.getUserRoles(chatId, userId);
    const allPermissions = new Set<string>();

    userRoles.forEach(role => {
      try {
        const permissions = JSON.parse(role.permissions || '[]');
        permissions.forEach((perm: string) => allPermissions.add(perm));
      } catch {
        // Ignore invalid JSON
      }
    });

    return Array.from(allPermissions);
  }

  // Territory methods
  async createTerritory(territory: any): Promise<any> {
    const id = randomUUID();
    const newTerritory = {
      ...territory,
      id,
      createdAt: territory.createdAt || new Date().toISOString()
    };
    this.territories.push(newTerritory);
    await this.writeJsonFile(this.territoriesFile, this.territories);
    return newTerritory;
  }

  async getUserTerritory(userId: string): Promise<any | null> {
    return this.territories.find(t => t.userId === userId) || null;
  }

  async getTerritoriesInArea(minX: number, maxX: number, minY: number, maxY: number): Promise<any[]> {
    return this.territories.filter(t =>
      t.x >= minX && t.x <= maxX && t.y >= minY && t.y <= maxY
    );
  }

  // War session methods
  async getWarSession(userId: string): Promise<any | null> {
    return this.warSessions.find(s => s.userId === userId) || null;
  }

  async createWarSession(session: any): Promise<any> {
    const id = randomUUID();
    const newSession = {
      ...session,
      id,
      createdAt: session.createdAt || new Date().toISOString()
    };
    this.warSessions.push(newSession);
    await this.writeJsonFile(this.warSessionsFile, this.warSessions);
    return newSession;
  }

  async updateWarSession(userId: string, x: number, y: number): Promise<void> {
    const sessionIndex = this.warSessions.findIndex(s => s.userId === userId);
    if (sessionIndex !== -1) {
      this.warSessions[sessionIndex] = {
        ...this.warSessions[sessionIndex],
        currentX: x,
        currentY: y,
        lastActivity: new Date().toISOString()
      };
      await this.writeJsonFile(this.warSessionsFile, this.warSessions);
    }
  }

  // This method was updated to initialize armyHamsters field for existing clans and users.
  async initializeData() {
    try {
      await this.loadData();

      // Инициализация поля armyHamsters для существующих кланов
      let clansUpdated = false;
      for (const clan of this.clans) {
        if (!clan.armyHamsters) {
          clan.armyHamsters = '0';
          clansUpdated = true;
        }
      }

      if (clansUpdated) {
        await this.writeJsonFile(join(this.dataDir, 'clans.json'), this.clans);
        log('Initialized armyHamsters field for existing clans');
      }

      // Инициализация поля armyHamsters для существующих пользователей
      let usersUpdated = false;
      for (const user of this.botUsers) {
        if (!user.armyHamsters) {
          user.armyHamsters = '0';
          usersUpdated = true;
        }
      }

      if (usersUpdated) {
        await this.saveBotUsers(this.botUsers);
        log('Initialized armyHamsters field for existing users');
      }

      log('JSON storage initialized successfully');
    } catch (error) {
      log(`Failed to initialize JSON storage: ${error}`);
      throw error;
    }
  }

  // Helper to save all data (assuming this is needed for updates like clan join requests)
  private async save(): Promise<void> {
    await this.writeJsonFile(this.usersFile, this.users);
    await this.writeJsonFile(this.botUsersFile, this.botUsers);
    await this.writeJsonFile(this.adTasksFile, this.adTasks);
    await this.writeJsonFile(this.adSubscriptionsFile, this.adSubscriptions);
    await this.writeJsonFile(this.penaltyChecksFile, this.penaltyChecks);
    await this.writeJsonFile(this.messagesFile, this.messages);
    await this.writeJsonFile(this.chatsFile, this.chats);
    await this.writeJsonFile(this.webMessagesFile, this.webMessages);
    await this.writeJsonFile(this.reactionSubmissionsFile, this.reactionSubmissions);
    await this.writeJsonFile(join(this.dataDir, 'clans.json'), this.clans);
    await this.writeJsonFile(join(this.dataDir, 'clan_memberships.json'), this.clanMemberships);
    await this.writeJsonFile(join(this.dataDir, 'clan_bonuses.json'), this.clanBonuses);
    await this.writeJsonFile(join(this.dataDir, 'clan_join_requests.json'), this.clanJoinRequests);
    await this.writeJsonFile(join(this.dataDir, 'chat_settings.json'), this.chatSettings);
    await this.writeJsonFile(join(this.dataDir, 'custom_roles.json'), this.customRoles);
    await this.writeJsonFile(join(this.dataDir, 'role_assignments.json'), this.roleAssignments);
    await this.writeJsonFile(this.territoriesFile, this.territories); // Save territories
    await this.writeJsonFile(this.warSessionsFile, this.warSessions); // Save war sessions
    // Add other files if necessary
  }
}

export const storage = new FileStorage();