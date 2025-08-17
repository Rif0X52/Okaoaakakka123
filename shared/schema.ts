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
  registrationStep: text("registration_step").default("none"), // none, awaiting_nickname, awaiting_password, awaiting_password_confirm, awaiting_contact, changing_nickname, changing_password, login_nickname, login_password, creating_ad_channel, creating_ad_chat, checking_admin_rights, awaiting_ad_price, awaiting_ad_subscribers
  hamsters: text("hamsters").default("0"), // Currency amount as string to handle large numbers
  referredBy: text("referred_by"), // ID of user who referred this user
  referralCode: text("referral_code").unique(), // Unique referral code for this user
});

export const adTasks = pgTable("ad_tasks", {
  id: varchar("id").primaryKey(),
  creatorId: text("creator_id").notNull(), // ID of user who created the ad
  type: text("type").notNull(), // "channel" or "chat"
  title: text("title").notNull(), // Channel/chat name
  link: text("link").notNull(), // Telegram link (@channel or t.me/...)
  totalAmount: text("total_amount").notNull(), // Total hamsters spent
  remainingAmount: text("remaining_amount").notNull(), // Remaining hamsters for rewards
  subscribersNeeded: text("subscribers_needed").notNull(), // Total subscribers needed
  subscribersGot: text("subscribers_got").default("0"), // Current subscriber count
  rewardPerSubscriber: text("reward_per_subscriber").default("600"), // 600 hamsters per subscriber
  isActive: boolean("is_active").default(true), // Whether task is still active
  createdAt: text("created_at").notNull(), // Creation timestamp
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
  createdAt: text("created_at").notNull(), // When penalty check was created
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
