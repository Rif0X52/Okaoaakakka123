import { sql } from "drizzle-orm";
import { pgTable, text, varchar, boolean } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod";

export const users = pgTable("users", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  username: text("username").notNull().unique(),
  password: text("password").notNull(),
});

export const botUsers = pgTable("bot_users", {
  id: varchar("id").primaryKey(),
  telegramId: text("telegram_id").notNull(),
  nickname: text("nickname").notNull().unique(),
  password: text("password"),
  firstName: text("first_name"),
  lastName: text("last_name"),
  username: text("username"),
  phoneNumber: text("phone_number"),
  isRegistered: boolean("is_registered").default(false),
  registrationStep: text("registration_step").default("none"), // none, awaiting_nickname, awaiting_password, awaiting_password_confirm, awaiting_contact, changing_nickname, changing_password, login_nickname, login_password, creating_ad_channel, creating_ad_chat, creating_post_view, checking_admin_rights, awaiting_ad_price, awaiting_ad_subscribers, awaiting_post_message, awaiting_post_price, awaiting_post_views
  hamsters: text("hamsters").default("0"), // Currency amount as string to handle large numbers
  referredBy: text("referred_by"), // ID of user who referred this user
  referralCode: text("referral_code").unique(), // Unique referral code for this user
  lastBonusClaim: text("last_bonus_claim"), // Last time user claimed daily bonus (ISO string)
  lastClanBonusClaim: text("last_clan_bonus_claim"), // Last time user claimed clan bonus (ISO string)
});

export const adTasks = pgTable("ad_tasks", {
  id: varchar("id").primaryKey(),
  creatorId: text("creator_id").notNull(), // ID of user who created the ad
  type: text("type").notNull(), // "channel", "chat", "post_view", or "reaction"
  title: text("title").notNull(), // Channel/chat name or post description
  link: text("link").notNull(), // Telegram link (@channel or t.me/...) or post URL
  totalAmount: text("total_amount").notNull(), // Total hamsters spent
  remainingAmount: text("remaining_amount").notNull(), // Remaining hamsters for rewards
  subscribersNeeded: text("subscribers_needed").notNull(), // Total subscribers needed or views needed
  subscribersGot: text("subscribers_got").default("0"), // Current subscriber count or view count
  rewardPerSubscriber: text("reward_per_subscriber").default("600"), // Hamsters per subscriber/view (600-1500 for reactions)
  isActive: boolean("is_active").default(true), // Whether task is still active
  createdAt: text("created_at").notNull(), // Creation timestamp
  postMessage: text("post_message"), // For post_view type: the actual post content to forward
  channelId: text("channel_id"), // For post_view type: source channel ID
  messageId: text("message_id"), // For post_view type: source message ID
  reactionType: text("reaction_type"), // For reaction type: "any" or "specific"
  reactionPhoto: text("reaction_photo"), // For specific reaction: photo showing required reaction
});

export const adSubscriptions = pgTable("ad_subscriptions", {
  id: varchar("id").primaryKey(),
  userId: text("user_id").notNull(), // User who subscribed
  taskId: text("task_id").notNull(), // Ad task they subscribed to
  subscribed: boolean("subscribed").default(false), // Whether subscription is confirmed
  rewardClaimed: boolean("reward_claimed").default(false), // Whether reward was claimed
  subscribedAt: text("subscribed_at"), // Subscription timestamp
});

export const penaltyChecks = pgTable("penalty_checks", {
  id: varchar("id").primaryKey(),
  userId: text("user_id").notNull(), // User to check
  taskId: text("task_id").notNull(), // Task they subscribed to
  rewardAmount: text("reward_amount").notNull(), // Original reward amount
  penaltyAmount: text("penalty_amount").notNull(), // Penalty amount (usually 2x reward)
  checkDate: text("check_date").notNull(), // When to check (7 days after subscription)
  checked: boolean("checked").default(false), // Whether check was completed
  penaltyApplied: boolean("penalty_applied").default(false), // Whether penalty was already applied
  secondChanceOffered: boolean("second_chance_offered").default(false), // Whether user was offered second chance
  secondChanceUsed: boolean("second_chance_used").default(false), // Whether user used second chance
  createdAt: text("created_at").notNull(), // When penalty check was created
});

export const messages = pgTable("messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  telegramChatId: text("telegram_chat_id").notNull(), // Telegram chat ID
  telegramUserId: text("telegram_user_id").notNull(), // Telegram user ID
  userName: text("user_name"), // User's display name
  messageText: text("message_text"), // Message content
  messageType: text("message_type").notNull().default("text"), // text, photo, document, etc.
  isFromBot: boolean("is_from_bot").default(false), // Message from bot or user
  createdAt: text("created_at").notNull().default(sql`now()`), // When message was sent
});

export const chats = pgTable("chats", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  telegramChatId: text("telegram_chat_id").notNull().unique(), // Telegram chat ID
  chatTitle: text("chat_title"), // Chat title/name
  chatType: text("chat_type").notNull(), // private, group, supergroup, channel
  isActive: boolean("is_active").default(true), // Whether bot is still in chat
  lastActivity: text("last_activity").notNull().default(sql`now()`), // Last message time
  antiSpamEnabled: boolean("anti_spam_enabled").default(true), // Anti-spam moderation enabled
  createdAt: text("created_at").notNull().default(sql`now()`), // When chat was created
});

export const webMessages = pgTable("web_messages", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  targetChatId: text("target_chat_id").notNull(), // Telegram chat to send to
  targetUserId: text("target_user_id"), // Specific user ID (for private messages)
  messageText: text("message_text").notNull(), // Message to send
  sent: boolean("sent").default(false), // Whether message was sent
  sentAt: text("sent_at"), // When message was sent
  createdAt: text("created_at").notNull().default(sql`now()`), // When message was created
});

export const reactionSubmissions = pgTable("reaction_submissions", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  userId: text("user_id").notNull(), // User who submitted reaction proof
  taskId: text("task_id").notNull(), // Reaction task they completed
  proofPhoto: text("proof_photo").notNull(), // Photo showing reaction was made
  status: text("status").default("pending"), // "pending", "approved", "rejected", "appealed"
  submittedAt: text("submitted_at").notNull().default(sql`now()`), // When proof was submitted
  reviewedAt: text("reviewed_at"), // When task creator reviewed
  appealedAt: text("appealed_at"), // When user appealed rejection
  reviewNote: text("review_note"), // Creator's review note
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export const insertBotUserSchema = createInsertSchema(botUsers).omit({
  id: true,
});

export const insertAdTaskSchema = createInsertSchema(adTasks).omit({
  id: true,
});

export const insertAdSubscriptionSchema = createInsertSchema(adSubscriptions).omit({
  id: true,
});

export const insertPenaltyCheckSchema = createInsertSchema(penaltyChecks).omit({
  id: true,
});

export const insertMessageSchema = createInsertSchema(messages).omit({
  id: true,
});

export const insertChatSchema = createInsertSchema(chats).omit({
  id: true,
});

export const insertWebMessageSchema = createInsertSchema(webMessages).omit({
  id: true,
});

export const clans = pgTable("clans", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  name: text("name").notNull().unique(), // Название клана
  ownerId: text("owner_id").notNull(), // ID владельца клана
  deputyId: text("deputy_id"), // ID заместителя клана
  treasury: text("treasury").default("0"), // Казна клана в хамяфках
  maxMembers: text("max_members").default("10"), // Максимальное количество участников
  createdAt: text("created_at").notNull().default(sql`now()`), // Дата создания
});

export const clanMemberships = pgTable("clan_memberships", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clanId: text("clan_id").notNull(), // ID клана
  userId: text("user_id").notNull(), // ID пользователя
  joinedAt: text("joined_at").notNull().default(sql`now()`), // Дата вступления
});

export const clanBonuses = pgTable("clan_bonuses", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clanId: text("clan_id").notNull(), // ID клана
  userId: text("user_id").notNull(), // ID пользователя, получившего бонус
  amount: text("amount").default("1000"), // Размер бонуса
  claimedAt: text("claimed_at").notNull().default(sql`now()`), // Дата получения
});

export const clanJoinRequests = pgTable("clan_join_requests", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  clanId: text("clan_id").notNull(), // ID клана
  userId: text("user_id").notNull(), // ID пользователя, подавшего запрос
  status: text("status").default("pending"), // pending, accepted, rejected
  requestedAt: text("requested_at").notNull().default(sql`now()`), // Дата подачи запроса
  processedAt: text("processed_at"), // Дата обработки запроса
  processedBy: text("processed_by"), // ID пользователя, обработавшего запрос
});

export const insertReactionSubmissionSchema = createInsertSchema(reactionSubmissions).omit({
  id: true,
});

export const insertClanSchema = createInsertSchema(clans).omit({
  id: true,
});

export const insertClanMembershipSchema = createInsertSchema(clanMemberships).omit({
  id: true,
});

export const insertClanBonusSchema = createInsertSchema(clanBonuses).omit({
  id: true,
});

export const chatMutes = pgTable("chat_mutes", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatId: text("chat_id").notNull(), // Telegram chat ID
  userId: text("user_id").notNull(), // Muted user's Telegram ID
  mutedBy: text("muted_by").notNull(), // Who muted them (Telegram ID)
  muteReason: text("mute_reason"), // Optional reason
  muteDuration: text("mute_duration").notNull(), // Duration in milliseconds
  muteUntil: text("mute_until").notNull(), // When mute expires (ISO string)
  isActive: boolean("is_active").default(true), // Whether mute is still active
  createdAt: text("created_at").notNull().default(sql`now()`), // When mute was applied
});

export const chatAdmins = pgTable("chat_admins", {
  id: varchar("id").primaryKey().default(sql`gen_random_uuid()`),
  chatId: text("chat_id").notNull(), // Telegram chat ID
  userId: text("user_id").notNull(), // Admin user's Telegram ID
  appointedBy: text("appointed_by").notNull(), // Who appointed them (Telegram ID)
  appointedAt: text("appointed_at").notNull().default(sql`now()`), // When appointed
});

export const insertClanJoinRequestSchema = createInsertSchema(clanJoinRequests).omit({
  id: true,
});

export const insertChatMuteSchema = createInsertSchema(chatMutes).omit({
  id: true,
});

export const insertChatAdminSchema = createInsertSchema(chatAdmins).omit({
  id: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type BotUser = typeof botUsers.$inferSelect;
export type InsertBotUser = z.infer<typeof insertBotUserSchema>;
export type AdTask = typeof adTasks.$inferSelect;
export type InsertAdTask = z.infer<typeof insertAdTaskSchema>;
export type AdSubscription = typeof adSubscriptions.$inferSelect;
export type InsertAdSubscription = z.infer<typeof insertAdSubscriptionSchema>;
export type PenaltyCheck = typeof penaltyChecks.$inferSelect;
export type InsertPenaltyCheck = z.infer<typeof insertPenaltyCheckSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Chat = typeof chats.$inferSelect;
export type InsertChat = z.infer<typeof insertChatSchema>;
export type WebMessage = typeof webMessages.$inferSelect;
export type InsertWebMessage = z.infer<typeof insertWebMessageSchema>;
export type ReactionSubmission = typeof reactionSubmissions.$inferSelect;
export type InsertReactionSubmission = z.infer<typeof insertReactionSubmissionSchema>;
export type Clan = typeof clans.$inferSelect;
export type InsertClan = z.infer<typeof insertClanSchema>;
export type ClanMembership = typeof clanMemberships.$inferSelect;
export type InsertClanMembership = z.infer<typeof insertClanMembershipSchema>;
export type ClanBonus = typeof clanBonuses.$inferSelect;
export type InsertClanBonus = z.infer<typeof insertClanBonusSchema>;
export type ClanJoinRequest = typeof clanJoinRequests.$inferSelect;
export type InsertClanJoinRequest = z.infer<typeof insertClanJoinRequestSchema>;
export type ChatMute = typeof chatMutes.$inferSelect;
export type InsertChatMute = z.infer<typeof insertChatMuteSchema>;
export type ChatAdmin = typeof chatAdmins.$inferSelect;
export type InsertChatAdmin = z.infer<typeof insertChatAdminSchema>;</old_str>
export type User = typeof users.$inferSelect;
export type BotUser = typeof botUsers.$inferSelect;
export type InsertBotUser = z.infer<typeof insertBotUserSchema>;
export type AdTask = typeof adTasks.$inferSelect;
export type InsertAdTask = z.infer<typeof insertAdTaskSchema>;
export type AdSubscription = typeof adSubscriptions.$inferSelect;
export type InsertAdSubscription = z.infer<typeof insertAdSubscriptionSchema>;
export type PenaltyCheck = typeof penaltyChecks.$inferSelect;
export type InsertPenaltyCheck = z.infer<typeof insertPenaltyCheckSchema>;
export type Message = typeof messages.$inferSelect;
export type InsertMessage = z.infer<typeof insertMessageSchema>;
export type Chat = typeof chats.$inferSelect;
export type InsertChat = z.infer<typeof insertChatSchema>;
export type WebMessage = typeof webMessages.$inferSelect;
export type InsertWebMessage = z.infer<typeof insertWebMessageSchema>;
export type ReactionSubmission = typeof reactionSubmissions.$inferSelect;
export type InsertReactionSubmission = z.infer<typeof insertReactionSubmissionSchema>;
export type Clan = typeof clans.$inferSelect;
export type InsertClan = z.infer<typeof insertClanSchema>;
export type ClanMembership = typeof clanMemberships.$inferSelect;
export type InsertClanMembership = z.infer<typeof insertClanMembershipSchema>;
export type ClanBonus = typeof clanBonuses.$inferSelect;
export type InsertClanBonus = z.infer<typeof insertClanBonusSchema>;
export type ClanJoinRequest = typeof clanJoinRequests.$inferSelect;
export type InsertClanJoinRequest = z.infer<typeof insertClanJoinRequestSchema>;
export type ChatMute = typeof chatMutes.$inferSelect;
export type InsertChatMute = z.infer<typeof insertChatMuteSchema>;
export type ChatAdmin = typeof chatAdmins.$inferSelect;
export type InsertChatAdmin = z.infer<typeof insertChatAdminSchema>;
