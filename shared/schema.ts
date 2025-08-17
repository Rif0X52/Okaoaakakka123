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
  registrationStep: text("registration_step").default("none"), // none, awaiting_nickname, awaiting_password, awaiting_password_confirm, awaiting_contact, changing_nickname, changing_password, login_nickname, login_password
  hamsters: text("hamsters").default("0"), // Currency amount as string to handle large numbers
  referredBy: text("referred_by"), // ID of user who referred this user
  referralCode: text("referral_code").unique(), // Unique referral code for this user
});

export const insertUserSchema = createInsertSchema(users).pick({
  username: true,
  password: true,
});

export const insertBotUserSchema = createInsertSchema(botUsers).omit({
  id: true,
});

export type InsertUser = z.infer<typeof insertUserSchema>;
export type User = typeof users.$inferSelect;
export type BotUser = typeof botUsers.$inferSelect;
export type InsertBotUser = z.infer<typeof insertBotUserSchema>;
