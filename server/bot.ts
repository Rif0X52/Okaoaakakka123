import TelegramBot from 'node-telegram-bot-api';
import { storage } from './storage';
import { log } from './vite';
import type { BotUser, AdTask } from '@shared/schema';
import { promises as fs } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { notifyAdminError as notifyError, notifyAdminTaskCreated, notifyAdminUserRegistered, notifyAdminClanCreated, notifyAdminClanDeleted, notifyAdminPenalty } from './notifications';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '7835836644:AAGbTQg8B6tRyW4OHJSD04CRamiLz90XDKY';
const ADMIN_ID = '5286005736'; // Admin Telegram ID

// Bonus system constants
const BONUS_AMOUNT = 2500;
const BONUS_COOLDOWN = 12 * 60 * 60 * 1000; // 12 hours in milliseconds

// Admin notification functions are now in notifications.ts

// Check bonus availability for user using database storage
async function getBonusStatus(telegramId: string) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      return { available: false, timeLeft: 'Пользователь не найден' };
    }

    const lastClaim = user.lastBonusClaim ? parseInt(user.lastBonusClaim) : 0;
    const now = Date.now();
    const timeSinceLastClaim = now - lastClaim;

    if (timeSinceLastClaim >= BONUS_COOLDOWN) {
      return { available: true, timeLeft: '' };
    }

    const timeLeft = BONUS_COOLDOWN - timeSinceLastClaim;
    const hoursLeft = Math.floor(timeLeft / (60 * 60 * 1000));
    const minutesLeft = Math.floor((timeLeft % (60 * 60 * 1000)) / (60 * 1000));

    return {
      available: false,
      timeLeft: `${hoursLeft}ч ${minutesLeft}м`
    };
  } catch (error) {
    log(`Error getting bonus status: ${error}`);
    return { available: false, timeLeft: 'Ошибка' };
  }
}

// Handle bonus claim
async function handleBonusClaim(telegramId: string, chatId: number) {
  const bonusStatus = await getBonusStatus(telegramId);

  if (!bonusStatus.available) {
    await bot.sendMessage(chatId,
      `❌ Бонус недоступен!\n\n` +
      `⏰ Осталось ждать: ${bonusStatus.timeLeft}\n` +
      `💰 Следующий бонус: ${BONUS_AMOUNT} хамяфков`
    );
    return;
  }

  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      await bot.sendMessage(chatId, 'Ошибка: пользователь не найден');
      return;
    }

    const currentHamsters = parseInt(user.hamsters || '0');
    const newBalance = currentHamsters + BONUS_AMOUNT;
    const now = Date.now();

    await storage.updateBotUser(user.id, {
      hamsters: newBalance.toString(),
      lastBonusClaim: now.toString()
    });

    await bot.sendMessage(chatId,
      `🎉 БОНУС ПОЛУЧЕН! 🎉\n\n` +
      `💰 Получено: ${BONUS_AMOUNT} хамяфков\n` +
      `💵 Новый баланс: ${newBalance} хамяфков\n\n` +
      `⏰ Следующий бонус через 12 часов!`
    );

    log(`User ${user.nickname} claimed bonus: ${BONUS_AMOUNT} hamsters, new balance: ${newBalance}`);

  } catch (error) {
    log(`Error claiming bonus: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении бонуса. Попробуйте позже.');
  }
}

if (!BOT_TOKEN) {
  throw new Error('TELEGRAM_BOT_TOKEN environment variable is required');
}

// Create bot instance
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Bot message handlers
export function setupBot() {
  log('Setting up Telegram bot...');

  // Handle admin commands
  bot.onText(/\/admin_give_hamsters (\d+) (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const adminId = msg.from?.id.toString() || '';

    // Check if user is admin
    if (adminId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для выполнения этой команды.');
      return;
    }

    const amountStr = match?.[1];
    const nickname = match?.[2];

    if (!amountStr || !nickname) {
      await bot.sendMessage(chatId, 'Неверный формат команды. Используйте: /admin_give_hamsters <сумма> <никнейм>');
      return;
    }

    // Handle large numbers properly
    const amount = BigInt(amountStr);

    if (amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма. Используйте: /admin_give_hamsters <сумма> <никнейм>');
      return;
    }

    try {
      const user = await storage.getBotUserByNickname(nickname);
      if (!user) {
        await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден.`);
        return;
      }

      // Set exact balance instead of adding to avoid scientific notation
      const updatedUser = await storage.updateBotUser(user.id, { hamsters: amountStr });
      if (updatedUser) {
        await bot.sendMessage(chatId,
          `Выдано ${amountStr} хамяфков пользователю ${nickname}.\n` +
          `Новый баланс: ${updatedUser.hamsters} хамяфков.`
        );

        // Notify user about the bonus
        try {
          await bot.sendMessage(user.telegramId,
            `🎉 Вы получили ${amountStr} хамяфков от администратора!\n` +
            `Ваш новый баланс: ${updatedUser.hamsters} хамяфков.`
          );
        } catch (error) {
          // Ignore if can't send private message
        }

        log(`Admin gave ${amountStr} hamsters to ${nickname}`);
      } else {
        await bot.sendMessage(chatId, 'Произошла ошибка при выдаче хамяфков.');
      }
    } catch (error) {
      log(`Error in admin give hamsters: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка при выполнении команды.');
    }
  });

  // Handle admin balance check
  bot.onText(/\/admin_balance (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const adminId = msg.from?.id.toString() || '';

    // Check if user is admin
    if (adminId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для выполнения этой команды.');
      return;
    }

    const nickname = match && match[1] ? match[1] : '';

    try {
      const user = await storage.getBotUserByNickname(nickname);
      if (!user) {
        await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден.`);
        return;
      }

      await bot.sendMessage(chatId,
        `Баланс пользователя ${nickname}:\n` +
        `${user.hamsters} хамяфков\n` +
        `ID: ${user.telegramId}\n` +
        `Зарегистрирован: ${user.isRegistered ? 'Да' : 'Нет'}`
      );

      log(`Admin checked balance for ${nickname}: ${user.hamsters} hamsters`);
    } catch (error) {
      log(`Error in admin balance check: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка при выполнении команды.');
    }
  });

  // Handle /menu command
  bot.onText(/\/menu/, async (msg) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);

      if (!user || !user.isRegistered) {
        await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Используйте /start для регистрации.');
        return;
      }

      await showMainMenu(chatId, user.nickname);
    } catch (error: any) {
      log(`Error handling /menu command: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle /admin_menu command for admins
  bot.onText(/\/admin_menu/, async (msg) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';

    if (telegramId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для доступа к админ панели.');
      return;
    }

    try {
      await showAdminMenu(chatId);
    } catch (error: any) {
      log(`Error handling /admin_menu command: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle /start command
  bot.onText(/\/start(.*)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const firstName = msg.from?.first_name || '';
    const lastName = msg.from?.last_name || '';
    const username = msg.from?.username || '';
    const referralCode = match && match[1] ? match[1].trim() : null;

    try {
      // Check if user already exists
      let user = await storage.getBotUserByTelegramId(telegramId);

      if (!user) {
        // Handle referral if provided
        let referredBy = null;
        if (referralCode) {
          const referrer = await storage.getBotUserByReferralCode(referralCode);
          if (referrer && referrer.telegramId !== telegramId) {
            referredBy = referrer.id;
          }
        }

        // Create new user
        user = await storage.createBotUser({
          telegramId,
          nickname: '',
          firstName,
          lastName,
          username,
          isRegistered: false,
          registrationStep: 'none',
          hamsters: '0',
          referredBy
        });

        // If user was referred, notify about bonus (will be given after registration)
        if (referredBy) {
          await bot.sendMessage(chatId, 'Добро пожаловать! Вы были приглашены другом. После регистрации вы и ваш друг получите бонусы!');
        }
      }

      // Handle role configuration parameter
      if (referralCode && referralCode.startsWith('configure_role_')) {
        const roleId = referralCode.replace('configure_role_', '');
        await handleRoleConfiguration(chatId, telegramId, roleId);
        return;
      }

      if (user.isRegistered) {
        // Show main menu for registered users
        await showMainMenu(chatId, user.nickname);
      } else {
        // Show registration choice
        await showRegistrationChoice(chatId);
      }
    } catch (error: any) {
      log(`Error handling /start command: ${error}`);
      await notifyError('Ошибка в команде /start', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle all messages for logging and web interface integration
  bot.on('message', async (msg) => {
    const chatId = msg.chat.id.toString();
    const telegramId = msg.from?.id.toString() || '';
    const userName = msg.from?.first_name || msg.from?.username || 'Неизвестно';
    const messageText = msg.text || msg.caption || '';
    const messageType = msg.photo ? 'photo' : msg.document ? 'document' : msg.video ? 'video' : 'text';

    // Save message to database
    try {
      await storage.createMessage({
        telegramChatId: chatId,
        telegramUserId: telegramId,
        userName,
        messageText,
        messageType,
        isFromBot: false
      });

      // Create or update chat information
      let chat = await storage.getChat(chatId);
      if (!chat) {
        await storage.createChat({
          telegramChatId: chatId,
          chatTitle: msg.chat.title || (msg.chat.type === 'private' ? userName : 'Приватный чат'),
          chatType: msg.chat.type,
          isActive: true
        });
      } else {
        await storage.updateChat(chatId, {
          lastActivity: new Date().toISOString(),
          isActive: true
        });
      }
    } catch (error) {
      log(`Error saving message: ${error}`);
    }

    // Handle commands
    if (msg.text?.startsWith('/')) return;

    const text = msg.text || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);

      if (!user) return;

      // Handle forwarded messages for post view ads (only in private chats)
      if (msg.chat.type === 'private' && msg.forward_from_chat && user.registrationStep === 'awaiting_post_message') {
        await handleForwardedMessage(Number(chatId), user, msg);
        return;
      }

      // In group chats, handle commands and moderation
      if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
        // Check if user is muted - restrict permissions and delete messages
        const activeMute = await storage.getActiveMute(chatId, telegramId);
        if (activeMute) {
          // Delete the message from muted user
          try {
            await bot.deleteMessage(chatId, msg.message_id);
            log(`Message deleted from muted user ${telegramId} in chat ${chatId}`);
          } catch (error) {
            log(`Could not delete message from muted user ${telegramId}: ${error}`);
          }

          // Also restrict user permissions
          try {
            await bot.restrictChatMember(chatId, parseInt(telegramId), {
              permissions: {
                can_send_messages: false,
                can_send_media_messages: false,
                can_send_other_messages: false,
                can_add_web_page_previews: false,
                can_send_polls: false,
                can_invite_users: false,
                can_pin_messages: false,
                can_change_info: false
              }
            });
            log(`User ${telegramId} is muted - permissions restricted in chat ${chatId}`);
          } catch (error) {
            log(`Could not restrict user permissions for ${telegramId}: ${error}`);
          }
          return;
        }
        // Check for anti-spam toggle commands (owner only)
        if (text.toLowerCase() === 'х отключить рекламу') {
          await handleAntiSpamToggle(msg, true); // Enable moderation (delete links)
          return;
        }

        if (text.toLowerCase() === 'х включить рекламу') {
          await handleAntiSpamToggle(msg, false); // Disable moderation (allow links)
          return;
        }

        // Check for balance request (just "х")
        if (text.toLowerCase() === 'х') {
          await handleBalanceCheck(msg);
          return;
        }

        // Check for roulette bet on red (х к 100)
        if (text.toLowerCase().match(/^х\s*к\s*(\d+)$/)) {
          await handleRouletteBet(msg);
          return;
        }

        // Check for roulette bet on black (х ч 100)
        if (text.toLowerCase().match(/^х\s*ч\s*(\d+)$/)) {
          await handleRouletteBet(msg);
          return;
        }

        // Check for roulette spin (х го)
        if (text.toLowerCase() === 'х го') {
          await handleRouletteSpin(msg);
          return;
        }

        // Check for mute command (х мут время причина)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+мут\s+/)) {
          await handleMuteCommand(msg);
          return;
        }

        // Check for admin appointment (х назначить админа / х админ)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+(назначить\s+админа?|админ)$/)) {
          await handleAppointAdmin(msg);
          return;
        }

        // Check for admin list command (х кто админ)
        if (text.toLowerCase() === 'х кто админ') {
          await handleShowAdmins(msg);
          return;
        }

        // Check for user info command (х кто я)
        if (text.toLowerCase() === 'х кто я') {
          await handleShowMyInfo(msg);
          return;
        }

        // Check for remove admin command (х снять админа)
        if (msg.reply_to_message && text.toLowerCase() === 'х снять админа') {
          await handleRemoveAdmin(msg);
          return;
        }

        // Check for ban command (х бан)
        if (msg.reply_to_message && text.toLowerCase() === 'х бан') {
          await handleBanCommand(msg);
          return;
        }

        // Check for unban command (х розбан / х разбан)
        if (msg.reply_to_message && (text.toLowerCase() === 'х розбан' || text.toLowerCase() === 'х разбан')) {
          await handleUnbanCommand(msg);
          return;
        }

        // Check for unmute commands (х снять мут, х размут)
        if (msg.reply_to_message && (text.toLowerCase() === 'х снять мут' || text.toLowerCase() === 'х размут')) {
          await handleUnmuteCommand(msg);
          return;
        }

        // Check for hide creator command (х скрыть создателя)
        if (text.toLowerCase() === 'х скрыть создателя') {
          await handleHideCreator(msg);
          return;
        }

        // Check for show creator command (х показать создателя)
        if (text.toLowerCase() === 'х показать создателя') {
          await handleShowCreator(msg);
          return;
        }

        // Check for fake creator command (х фейк создатель)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+фейк\s+создатель$/)) {
          await handleFakeCreator(msg);
          return;
        }

        // Check for create custom role command (х создать [название])
        if (text.toLowerCase().match(/^х\s+создать\s+.+$/)) {
          await handleCreateCustomRole(msg);
          return;
        }

        // Check for assign custom role command (х назначить [роль])
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+назначить\s+.+$/)) {
          await handleAssignCustomRole(msg);
          return;
        }

        // Check for role configuration command (х настроить роль [название])
        if (text.toLowerCase().match(/^х\s+настроить\s+роль\s+/)) {
          await handleRoleConfigurationCommand(msg);
          return;
        }

        // Check for role deletion command (х удалить роль [название])
        if (text.toLowerCase().match(/^х\s+удалить\s+роль\s+/)) {
          await handleRoleDelete(msg);
          return;
        }

        // Check for role configuration command (х настроить роль [название])
        if (text.toLowerCase().match(/^х\s+настроить\s+роль\s+/)) {
          await handleRoleConfigurationCommand(msg);
          return;
        }

        // Check for hamsters transfer (х + amount + reply)
        if (msg.reply_to_message && text.toLowerCase().startsWith('х ')) {
          await handleHamstersTransfer(msg);
          return;
        }

        // Check for spam links and moderate them
        await handleAntiSpamModeration(msg);

        // Ignore all other messages in group chats
        return;
      }

      // Only handle bot interactions in private chats
      if (msg.chat.type === 'private') {
        // Handle menu button clicks (only in private chats)
        if (text === 'Профиль' && user.isRegistered) {
          await showProfile(Number(chatId), user);
          return;
        }

        if (text === 'Зарабатывать' && user.isRegistered) {
          await showEarnMenu(Number(chatId), user);
          return;
        }

        if (text === 'Рекламировать' && user.isRegistered) {
          await showAdvertiseMenu(Number(chatId), user);
          return;
        }

        if (text === 'Клан' && user.isRegistered) {
          await showClanMenu(Number(chatId), user);
          return;
        }

        // Handle registration/editing states (only in private chats)
        if (user.registrationStep === 'awaiting_nickname') {
          await handleNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_password') {
          await handlePasswordInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_password_confirm') {
          await handlePasswordConfirmation(Number(chatId), user, text);
        } else if (user.registrationStep === 'changing_nickname') {
          await handleNicknameChange(Number(chatId), user, text);
        } else if (user.registrationStep === 'changing_password') {
          await handlePasswordChange(Number(chatId), user, text);
        } else if (user.registrationStep === 'login_nickname') {
          await handleLoginNickname(Number(chatId), user, text);
        } else if (user.registrationStep === 'login_password') {
          await handleLoginPassword(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_ad_channel') {
          await handleChannelAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_ad_chat') {
          await handleChatAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_post_view') {
          await handlePostViewInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_post_message') {
          // Handle forwarded messages for post view
          return;
        } else if (user.registrationStep === 'awaiting_post_price') {
          await handlePostPriceInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_post_views') {
          await handlePostViewsInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_ad_price') {
          // Check ad type to call correct price handler
          const adInfo = JSON.parse(user.password || '{}');
          if (adInfo.type === 'reaction') {
            await handleReactionPriceInput(Number(chatId), user, text);
          } else {
            await handlePostPriceInput(Number(chatId), user, text);
          }
        } else if (user.registrationStep === 'awaiting_reaction_price') {
          await handleReactionPriceInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_reaction_count') {
          await handleReactionCountInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_ad_subscribers') {
          await handleAdSubscribersInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_reaction_ad' || user.registrationStep === 'awaiting_reaction_link') {
          await handleReactionAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_reaction_photo') {
          await handleReactionPhotoInput(Number(chatId), user, msg);
        } else if (user.registrationStep === 'awaiting_reaction_proof') {
          await handleReactionProofInput(Number(chatId), user, msg);
        } else if (user.registrationStep && user.registrationStep.startsWith('awaiting_reaction_proof_')) {
          await handleReactionProofInput(Number(chatId), user, msg);
        } else if (user.registrationStep === 'awaiting_post_view_confirmation') {
          // Handle confirmation - this should be handled by callback buttons
          return;
        } else if (user.registrationStep === 'awaiting_ad_confirmation') {
          // Handle confirmation - this should be handled by callback buttons
          return;
        } else if (user.registrationStep === 'creating_clan_name') {
          await handleClanNameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'adding_to_treasury') {
          await handleTreasuryInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'searching_clans') {
          await handleClanSearchInput(Number(chatId), user, text);
        } else if (user.registrationStep && user.registrationStep.startsWith('setting_deputy_')) {
          await handleDeputyNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep && user.registrationStep.startsWith('removing_member_')) {
          await handleRemoveMemberNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'buying_army_hamsters') {
          await handleArmyHamstersInput(Number(chatId), user, text);
        }
      }

      // Apply anti-spam moderation in group chats after all command processing
      if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
        await handleAntiSpamModeration(msg);
      }
    } catch (error: any) {
      log(`Error handling message: ${error}`);
      await notifyError('Ошибка при обработке сообщения', error.toString(), telegramId);
      // Only send error messages in private chats
      if (msg.chat.type === 'private') {
        await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
      }
    }
  });

  // Handle callback queries (button presses)
  bot.on('callback_query', async (callbackQuery) => {
    const chatId = callbackQuery.message?.chat.id;
    const telegramId = callbackQuery.from.id.toString();
    const data = callbackQuery.data;

    if (!chatId || !data) return;

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);
      if (!user) return;

      await bot.answerCallbackQuery(callbackQuery.id);

      switch (data) {
        case 'confirm_password':
          await confirmPassword(Number(chatId), user);
          break;
        case 'reject_password':
          await rejectPassword(Number(chatId), user);
          break;
        case 'change_nickname':
          await startNicknameChange(chatId, user);
          break;
        case 'change_password':
          await startPasswordChange(chatId, user);
          break;
        case 'delete_account':
          await confirmDeleteAccount(chatId, user);
          break;
        case 'confirm_delete':
          await deleteAccount(chatId, user);
          break;
        case 'cancel_delete':
          await showAdditionalMenu(chatId);
          break;
        case 'back_to_profile':
          await showProfile(chatId, user);
          break;
        case 'referral_link':
          await showReferralLink(chatId, user);
          break;
        case 'create_account':
          // Check account limit before allowing new registration
          const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
          const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;
          if (registeredCount >= 3) {
            await bot.sendMessage(chatId, 'Вы уже создали максимальное количество аккаунтов (3). Удалите один из существующих аккаунтов, чтобы создать новый.');
            await showAdditionalMenu(chatId);
            return;
          }

          // Create new unregistered user for this telegram account
          const newUser = await storage.createBotUser({
            telegramId,
            nickname: '',
            firstName: user.firstName,
            lastName: user.lastName,
            username: user.username,
            isRegistered: false,
            registrationStep: 'awaiting_nickname',
            hamsters: '0'
          });

          await startNewRegistration(chatId);
          break;
        case 'advertise_channel':
          await startChannelAd(chatId, user);
          break;
        case 'advertise_chat':
          await startChatAd(chatId, user);
          break;
        case 'advertise_post_view':
          await startPostViewAd(chatId, user);
          break;
        case 'advertise_reaction':
          await startReactionAd(chatId, user);
          break;
        case 'reaction_type_1':
          await handleReactionType(chatId, user, 1);
          break;
        case 'reaction_type_2':
          await handleReactionType(chatId, user, 2);
          break;
        case 'check_admin_rights':
          await checkAdminRights(Number(chatId), user);
          break;
        case 'confirm_ad':
          await confirmAdCreation(chatId, user);
          break;
        case 'confirm_ad_creation':
          await confirmAdCreation(chatId, user);
          break;
        case 'confirm_post_view_ad':
          await confirmPostViewAd(chatId, user);
          break;
        case 'confirm_reaction_ad':
          await confirmReactionAd(chatId, user);
          break;
        case 'cancel_ad':
          await showAdvertiseMenu(chatId, user);
          break;
        case 'back_to_earn':
          await showEarnMenu(chatId, user);
          break;
        case 'earn_channels':
          await showEarnChannels(chatId, user);
          break;
        case 'earn_chats':
          await showEarnChats(chatId, user);
          break;
        case 'earn_post_views':
          await showEarnPostViews(chatId, user);
          break;
        case 'earn_reactions':
          await showEarnReactions(chatId, user);
          break;
        case 'back_to_main':
          await showMainMenu(chatId, user.nickname);
          break;
        case 'back_to_advertise':
          await showAdvertiseMenu(chatId, user);
          break;
        case 'view_appeals':
          await showAppeals(chatId);
          break;
        case 'login_account':
          await startLogin(chatId);
          break;
        case 'register_new':
          // Check account limit before allowing new registration
          const existingAccounts = await storage.getBotUsersByTelegramId(telegramId);
          if (existingAccounts.length >= 3) {
            await bot.sendMessage(chatId, 'Вы уже создали максимальное количество аккаунтов (3). Удалите один из существующих аккаунтов, чтобы создать новый.');
            await showRegistrationChoice(chatId);
            return;
          }
          await startNewRegistration(chatId);
          await storage.updateBotUser(user.id, { registrationStep: 'awaiting_nickname' });
          break;
        case 'switch_accounts':
          await showAccountSwitcher(chatId, telegramId);
          break;
        case 'claim_bonus':
          await handleBonusClaim(telegramId, chatId);
          break;
        case 'donate_menu':
          await showDonateMenu(chatId);
          break;
        case 'additional_menu':
          await showAdditionalMenu(chatId);
          break;
        case 'show_commands':
          await showCommands(chatId, user);
          break;
        case 'support_contact':
          await showSupportContact(chatId);
          break;
        case 'clan_menu':
          await showClanMenu(chatId, user);
          break;
        case 'create_clan':
          await startClanCreation(chatId, user);
          break;
        case 'join_clan':
          await showJoinClanMenu(chatId, user);
          break;
        case 'my_clan':
          await showMyClan(chatId, user);
          break;
        case 'delete_clan':
          await confirmDeleteClan(chatId, user);
          break;
        case 'confirm_delete_clan':
          await deleteClan(chatId, user);
          break;
        case 'cancel_delete_clan':
          await showMyClan(chatId, user);
          break;
        case 'leave_clan':
          await confirmLeaveClan(chatId, user);
          break;
        case 'confirm_leave_clan':
          await leaveClan(chatId, user);
          break;
        case 'cancel_leave_clan':
          await showMyClan(chatId, user);
          break;
        case 'claim_clan_bonus':
          await handleClanBonusClaim(user.telegramId, chatId);
          break;
        case 'back_to_clan':
          await showClanMenu(chatId, user);
          break;
        case 'add_to_treasury':
          await handleAddToTreasury(chatId, user);
          break;
        case 'search_clans':
          await startClanSearch(chatId, user);
          break;
        case 'clan_stats':
          await showClanStats(chatId, user);
          break;

        case 'clan_shop':
          await showClanShop(chatId, user);
          break;
        case 'clan_stats_treasury':
          await showClanStatsByTreasury(chatId, user);
          break;
        case 'clan_stats_army':
          await showClanStatsByArmy(chatId, user);
          break;
        case 'clan_shop':
          await showClanShop(chatId, user);
          break;
        case 'buy_army_hamsters':
          await startBuyArmyHamsters(chatId, user);
          break;
        default:
          // Handle account switching
          if (data.startsWith('switch_to_')) {
            const accountId = data.replace('switch_to_', '');
            await switchToAccount(chatId, telegramId, accountId);
          }
          // Handle task subscription
          else if (data.startsWith('subscribe_')) {
            const taskId = data.replace('subscribe_', '');
            await subscribeToTask(chatId, user, taskId);
          }
          // Handle role permission toggle
          else if (data.startsWith('toggle_perm_')) {
            const [, , roleId, permission] = data.split('_');
            await toggleRolePermission(callbackQuery, Number(chatId), telegramId, roleId, permission);
          }
          // Handle role save
          else if (data.startsWith('save_role_')) {
            const roleId = data.replace('save_role_', '');
            await saveRoleConfiguration(callbackQuery, Number(chatId), telegramId, roleId);
          }
          // Handle subscription check
          else if (data.startsWith('check_')) {
            const taskId = data.replace('check_', '');
            await checkSubscription(chatId, user, taskId);
          }
          // Handle post view viewing
          else if (data.startsWith('view_post_')) {
            const taskId = data.replace('view_post_', '');
            await viewPost(chatId, user, taskId);
          }
          // Handle next post
          else if (data.startsWith('next_post_')) {
            const taskId = data.replace('next_post_', '');
            await showEarnPostViews(chatId, user); // Redirect to showEarnPostViews to get the next task
          }
          // Handle task deletion
          else if (data.startsWith('delete_task_')) {
            const taskId = data.replace('delete_task_', '');
            await deleteUserTask(chatId, user, taskId);
          }
          // Handle task deletion confirmation
          else if (data.startsWith('confirm_delete_task_')) {
            const taskId = data.replace('confirm_delete_task_', '');
            await confirmDeleteTask(chatId, user, taskId);
          }
          // Handle task deletion cancellation
          else if (data.startsWith('cancel_delete_task_')) {
            await showMyTasks(chatId, user);
          }
          // Handle donate star options
          else if (data.startsWith('donate_')) {
            await handleDonateStars(chatId, data);
          }

          // Handle reaction proof upload
          else if (data.startsWith('upload_reaction_proof_')) {
            const taskId = data.replace('upload_reaction_proof_', '');
            await uploadReactionProof(chatId, user, taskId);
          }
          // Handle reaction proof review by task owner
          else if (data.startsWith('approve_proof_')) {
            const proofId = data.replace('approve_proof_', '');
            await reviewReactionProof(chatId, user, proofId, 'approved');
          }
          else if (data.startsWith('reject_proof_')) {
            const proofId = data.replace('reject_proof_', '');
            await reviewReactionProof(chatId, user, proofId, 'rejected');
          }
          // Handle appeals
          else if (data.startsWith('appeal_proof_')) {
            const proofId = data.replace('appeal_proof_', '');
            await submitAppeal(chatId, user, proofId);
          }
          // Handle admin appeal review
          else if (data.startsWith('admin_approve_appeal_')) {
            const proofId = data.replace('admin_approve_appeal_', '');
            await adminApproveAppeal(chatId, proofId);
          }
          else if (data.startsWith('admin_reject_appeal_')) {
            const proofId = data.replace('admin_reject_appeal_', '');
            await adminRejectAppeal(chatId, proofId);
          }
          // Handle viewing reaction photo
          else if (data.startsWith('view_reaction_photo_')) {
            const taskId = data.replace('view_reaction_photo_', '');
            await viewReactionPhoto(chatId, user, taskId);
          }
          // Handle clan join requests
          else if (data.startsWith('request_join_')) {
            const clanId = data.replace('request_join_', '');
            await requestJoinClan(chatId, user, clanId);
          }
          // Handle clan join request responses
          else if (data.startsWith('accept_join_req_')) {
            const requestId = data.replace('accept_join_req_', '');
            await acceptClanJoinRequest(chatId, user, requestId);
          }
          else if (data.startsWith('reject_join_req_')) {
            const requestId = data.replace('reject_join_req_', '');
            await rejectClanJoinRequest(chatId, user, requestId);
          }
          // Handle clan management
          else if (data.startsWith('clan_requests_')) {
            const clanId = data.replace('clan_requests_', '');
            await showClanRequests(chatId, user, clanId);
          }
          else if (data.startsWith('set_deputy_')) {
            const clanId = data.replace('set_deputy_', '');
            await startSetDeputy(chatId, user, clanId);
          }
          else if (data.startsWith('remove_deputy_')) {
            const clanId = data.replace('remove_deputy_', '');
            await removeClanDeputy(chatId, user, clanId);
          }
          else if (data.startsWith('confirm_deputy_')) {
            const params = data.split('_');
            if (params.length === 3) {
              const deputyIdSuffix = params[2];
              // Need to find the full user ID from the suffix if it's stored that way
              // For now, assuming direct ID or requires lookup
              await bot.sendMessage(chatId, 'Функция подтверждения назначения заместителя в разработке.');
            }
          }
          else if (data.startsWith('remove_member_')) {
            const clanId = data.replace('remove_member_', '');
            await startRemoveMember(chatId, user, clanId);
          }
          else if (data.startsWith('crm_')) { // Callback data for confirmRemoveMember
            const parts = data.split('_');
            if (parts.length === 3) {
              const memberIdSuffix = parts[1];
              const clanIdSuffix = parts[2];

              // Найти полные ID по суффиксам
              const allUsers = await storage.getBotUsers();
              const memberUser = allUsers.find((u: any) => u.id.endsWith(memberIdSuffix));

              const allClans = await storage.getAllClans();
              const clan = allClans.find(c => c.id.endsWith(clanIdSuffix));

              if (memberUser && clan) {
                await confirmRemoveMember(chatId, user, memberUser.id, clan.id);
              } else {
                await bot.sendMessage(chatId, 'Ошибка: участник или клан не найдены.');
              }
            }
          }


          break;
      }
    } catch (error: any) {
      log(`Error handling callback query: ${error}`);
      await notifyAdminError('Ошибка при обработке callback query', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  log('Telegram bot setup complete');
}

async function showRegistrationChoice(chatId: number) {
  const telegramId = chatId.toString();
  const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
  const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;

  let welcomeText = `Добро пожаловать в наш бот!

Выберите действие:`;

  if (registeredCount >= 3) {
    welcomeText += `\n\n⚠️ У вас уже есть максимальное количество аккаунтов (3)`;
  }

  const buttons = [];

  if (registeredCount < 3) {
    buttons.push([{ text: 'Создать аккаунт', callback_data: 'register_new' }]);
  }

  buttons.push([{ text: 'Войти в аккаунт', callback_data: 'login_account' }]);

  const keyboard = {
    inline_keyboard: buttons
  };

  await bot.sendMessage(chatId, welcomeText, { reply_markup: keyboard });
}

async function startNewRegistration(chatId: number) {
  const welcomeText = `Создание нового аккаунта

Пожалуйста, введите желаемый никнейм:
• Минимум 3 символа
• Максимум 20 символов
• Русские/английские буквы, цифры и _`;

  await bot.sendMessage(chatId, welcomeText);
}

async function handleNicknameInput(chatId: number, user: BotUser, nickname: string) {
  // Validate nickname
  if (nickname.length < 3) {
    await bot.sendMessage(chatId, 'Никнейм должен содержать минимум 3 символа. Попробуйте еще раз:');
    return;
  }

  if (nickname.length > 20) {
    await bot.sendMessage(chatId, 'Никнейм не должен превышать 20 символов. Попробуйте еще раз:');
    return;
  }

  // Updated regex to support Russian and English letters, numbers, and underscore
  if (!/^[a-zA-Zа-яА-Я0-9_]+$/.test(nickname)) {
    await bot.sendMessage(chatId, 'Никнейм может содержать только русские, латинские буквы, цифры и знак подчеркивания. Попробуйте еще раз:');
    return;
  }

  // Check if nickname is unique
  const existingUser = await storage.getBotUserByNickname(nickname);
  if (existingUser) {
    await bot.sendMessage(chatId, 'Этот никнейм уже занят. Выберите другой:');
    return;
  }

  // Update user with nickname and move to password step
  await storage.updateBotUser(user.id, {
    nickname,
    registrationStep: 'awaiting_password'
  });

  await bot.sendMessage(chatId, `Никнейм "${nickname}" принят!

Теперь создайте пароль для вашего аккаунта.
Пароль должен содержать минимум 6 символов:`);
}

async function handlePasswordInput(chatId: number, user: BotUser, password: string) {
  // Validate password
  if (password.length < 6) {
    await bot.sendMessage(chatId, 'Пароль должен содержать минимум 6 символов. Попробуйте еще раз:');
    return;
  }

  if (password.length > 50) {
    await bot.sendMessage(chatId, 'Пароль не должен превышать 50 символов. Попробуйте еще раз:');
    return;
  }

  // Complete registration immediately after password
  await storage.updateBotUser(user.id, {
    password: password,
    registrationStep: 'none',
    isRegistered: true
  });

  // Notify admin about new registration
  await notifyAdminUserRegistered(user.nickname, user.telegramId, user.referredBy);

  await bot.sendMessage(chatId, `🎉 Регистрация завершена!

Добро пожаловать в наш бот!

Ваши данные:
• Никнейм: ${user.nickname}
• Пароль: установлен

Теперь вы можете пользоваться всеми функциями бота!`);

  // Show main menu
  setTimeout(() => showMainMenu(chatId, user.nickname), 2000);
}

async function handlePasswordConfirmation(chatId: number, user: BotUser, confirmation: string) {
  if (confirmation.toLowerCase() === 'да' || confirmation.toLowerCase() === 'yes') {
    // Complete registration immediately after password confirmation
    await storage.updateBotUser(user.id, {
      registrationStep: 'none',
      isRegistered: true
    });

    // Notify admin about new registration
    await notifyAdminUserRegistered(user.nickname, user.telegramId, user.referredBy);

    await bot.sendMessage(chatId, `🎉 Регистрация завершена!

Добро пожаловать в наш бот!

Ваши данные:
• Никнейм: ${user.nickname}
• Пароль: подтвержден

Теперь вы можете пользоваться всеми функциями бота!`);

    // Show main menu
    setTimeout(() => showMainMenu(chatId, user.nickname), 2000);
  } else {
    // Reject password, ask for new one
    await storage.updateBotUser(user.id, {
      password: null,
      registrationStep: 'awaiting_password'
    });

    await bot.sendMessage(chatId, `Пароль отклонен.

Введите новый пароль для вашего аккаунта.
Пароль должен содержать минимум 6 символов:`);
  }
}

async function showMainMenu(chatId: number, nickname: string) {
  const menuText = `Добро пожаловать, ${nickname}!`;

  const keyboard = {
    keyboard: [
      [{ text: 'Клан' }],
      [{ text: 'Зарабатывать' }, { text: 'Рекламировать' }],
      [{ text: 'Профиль' }]
    ],
    resize_keyboard: true,
    one_time_keyboard: false
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function showProfile(chatId: number, user: BotUser) {
  const hamsters = user.hamsters || '0';

  // Check if bonus is available
  const bonusStatus = await getBonusStatus(user.telegramId);

  let profileText = `👤 Профиль\n\n`;
  profileText += `Никнейм: ${user.nickname}\n`;
  profileText += `ID: ${user.telegramId}\n`;
  profileText += `🐹 Хамяфки: ${user.hamsters || '0'}\n`;

  // Show army hamsters if user is in a clan
  const userClan = await storage.getUserClan(user.id);
  if (userClan) {
    profileText += `⚔️ Армия хамяков: ${userClan.armyHamsters || '0'}\n`;
  }
  profileText += `\n`;

  // Check referral code
  if (user.referralCode) {
    profileText += `🔗 Ваша реферальная ссылка:\n`;
    profileText += `https://t.me/${process.env.BOT_USERNAME}?start=${user.referralCode}\n\n`;
  }

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Дополнительно', callback_data: 'additional_menu' }],
      [{ text: bonusStatus.available ? '🎁 Бонус (2500)' : `🎁 Бонус (${bonusStatus.timeLeft})`, callback_data: 'claim_bonus' }],
      [{ text: '⭐ Донат', callback_data: 'donate_menu' }]
    ]
  };

  await bot.sendMessage(chatId, profileText, { reply_markup: keyboard });
}

async function showAdditionalMenu(chatId: number) {
  const telegramId = chatId.toString();
  const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
  const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;

  const menuText = `Дополнительные настройки

Выберите что хотите изменить:`;

  const buttons = [
    [{ text: 'Изменить никнейм', callback_data: 'change_nickname' }],
    [{ text: 'Изменить пароль', callback_data: 'change_password' }],
    [{ text: 'Реф ссылка', callback_data: 'referral_link' }],
    [{ text: 'Команды', callback_data: 'show_commands' }],
    [{ text: 'Поддержка', url: 'https://t.me/cat10010' }]
  ];

  // Add create account button if user has less than 3 accounts
  if (registeredCount < 3) {
    buttons.push([{ text: 'Создать аккаунт', callback_data: 'create_account' }]);
  }

  buttons.push(
    [{ text: 'Удалить аккаунт', callback_data: 'delete_account' }],
    [{ text: 'Назад к профилю', callback_data: 'back_to_profile' }]
  );

  const keyboard = {
    inline_keyboard: buttons
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function startNicknameChange(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'changing_nickname'
  });

  await bot.sendMessage(chatId, `Текущий никнейм: ${user.nickname}

Введите новый никнейм:
• Минимум 3 символа
• Максимум 20 символов
• Русские/английские буквы, цифры и _`);
}

async function handleNicknameChange(chatId: number, user: BotUser, newNickname: string) {
  // Validate nickname (same validation as registration)
  if (newNickname.length < 3) {
    await bot.sendMessage(chatId, 'Никнейм должен содержать минимум 3 символа. Попробуйте еще раз:');
    return;
  }

  if (newNickname.length > 20) {
    await bot.sendMessage(chatId, 'Никнейм не должен превышать 20 символов. Попробуйте еще раз:');
    return;
  }

  if (!/^[a-zA-Zа-яА-Я0-9_]+$/.test(newNickname)) {
    await bot.sendMessage(chatId, 'Никнейм может содержать только русские, латинские буквы, цифры и знак подчеркивания. Попробуйте еще раз:');
    return;
  }

  // Check if nickname is unique (excluding current user)
  const existingUser = await storage.getBotUserByNickname(newNickname);
  if (existingUser && existingUser.id !== user.id) {
    await bot.sendMessage(chatId, 'Этот никнейм уже занят. Выберите другой:');
    return;
  }

  // Update nickname
  await storage.updateBotUser(user.id, {
    nickname: newNickname,
    registrationStep: 'none'
  });

  // Notify admin about nickname change
  await notifyAdminNicknameChange(user, newNickname);

  await bot.sendMessage(chatId, `Никнейм успешно изменен!

Старый: ${user.nickname}
Новый: ${newNickname}`);

  // Show updated profile
  setTimeout(() => showProfile(chatId, { ...user, nickname: newNickname }), 1000);
}

async function startPasswordChange(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'changing_password'
  });

  await bot.sendMessage(chatId, `Изменение пароля

Введите новый пароль:
• Минимум 6 символов
• Максимум 50 символов`);
}

async function handlePasswordChange(chatId: number, user: BotUser, newPassword: string) {
  // Validate password
  if (newPassword.length < 6) {
    await bot.sendMessage(chatId, 'Пароль должен содержать минимум 6 символов. Попробуйте еще раз:');
    return;
  }

  if (newPassword.length > 50) {
    await bot.sendMessage(chatId, 'Пароль не должен превышать 50 символов. Попробуйте еще раз:');
    return;
  }

  // Update password
  await storage.updateBotUser(user.id, {
    password: newPassword,
    registrationStep: 'none'
  });

  await bot.sendMessage(chatId, `Пароль успешно изменен!

Новый пароль сохранен в системе.`);

  // Show profile
  setTimeout(() => showProfile(chatId, user), 1000);
}

async function requestContact(chatId: number) {
  const requestText = `Поделиться контактом

Чтобы поделиться вашим номером телефона, нажмите кнопку ниже:`;

  const keyboard = {
    keyboard: [
      [{ text: 'Поделиться контактом', request_contact: true }]
    ],
    one_time_keyboard: true,
    resize_keyboard: true
  };

  await bot.sendMessage(chatId, requestText, { reply_markup: keyboard });
}

// Contact sharing removed from registration process

// Delete account functions
async function confirmDeleteAccount(chatId: number, user: BotUser) {
  const confirmText = `Удаление аккаунта

Вы уверены, что хотите удалить свой аккаунт?
Все данные будут безвозвратно утеряны.

Никнейм: ${user.nickname}
ID: ${user.telegramId}`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: 'Да, удалить', callback_data: 'confirm_delete' },
        { text: 'Отменить', callback_data: 'cancel_delete' }
      ]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function deleteAccount(chatId: number, user: BotUser) {
  try {
    // Delete user from storage
    const deleted = await storage.deleteBotUser(user.id);

    if (deleted) {
      // Notify admin about account deletion
      await notifyAdminAccountDeletion(user);

      await bot.sendMessage(chatId, `Аккаунт успешно удален.

Никнейм "${user.nickname}" освобожден.
Для создания нового аккаунта используйте /start`);
    } else {
      await bot.sendMessage(chatId, 'Произошла ошибка при удалении аккаунта.');
    }
  } catch (error: any) {
    log(`Error deleting account: ${error}`);
    await notifyAdminError('Ошибка при удалении аккаунта', error.toString(), user.telegramId);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении аккаунта.');
  }
}

// Login functions
async function startLogin(chatId: number) {
  const loginText = `Вход в аккаунт

Введите ваш никнейм:`;

  // Update user step
  const telegramId = chatId.toString();
  const user = await storage.getBotUserByTelegramId(telegramId);
  if (user) {
    await storage.updateBotUser(user.id, { registrationStep: 'login_nickname' });
  }

  await bot.sendMessage(chatId, loginText);
}

async function handleLoginNickname(chatId: number, user: BotUser, nickname: string) {
  // Find user by nickname
  const targetUser = await storage.getBotUserByNickname(nickname);

  if (!targetUser) {
    await bot.sendMessage(chatId, 'Пользователь с таким никнеймом не найден. Попробуйте еще раз:');
    return;
  }

  if (!targetUser.isRegistered || !targetUser.password) {
    await bot.sendMessage(chatId, 'Этот аккаунт не завершил регистрацию. Попробуйте другой никнейм:');
    return;
  }

  // Store target user ID temporarily
  await storage.updateBotUser(user.id, {
    registrationStep: 'login_password',
    // Store target user ID in a temporary field (we'll add this to schema if needed)
    password: targetUser.id // temporary storage
  });

  await bot.sendMessage(chatId, `Никнейм найден: ${nickname}

Введите пароль:`);
}

async function handleLoginPassword(chatId: number, user: BotUser, password: string) {
  try {
    // Get target user ID from temporary storage
    const targetUserId = user.password; // temporary storage
    const targetUser = await storage.getBotUser(targetUserId || '');

    if (!targetUser || targetUser.password !== password) {
      await bot.sendMessage(chatId, 'Неверный пароль. Попробуйте еще раз:');
      return;
    }

    // Reset current user registration step
    await storage.updateBotUser(user.id, {
      registrationStep: 'none'
    });

    await bot.sendMessage(chatId, `Успешный вход в аккаунт!

Добро пожаловать, ${targetUser.nickname}!`);

    // Show main menu
    setTimeout(() => showMainMenu(chatId, targetUser.nickname), 1000);
  } catch (error) {
    log(`Error during login: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при входе в аккаунт.');
  }
}

// Account switching functions
async function showAccountSwitcher(chatId: number, telegramId: string) {
  try {
    const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
    const registeredAccounts = userAccounts.filter(acc => acc.isRegistered);

    if (registeredAccounts.length <= 1) {
      await bot.sendMessage(chatId, 'У вас только один зарегистрированный аккаунт. Создайте дополнительные аккаунты для переключения.');
      return;
    }

    const switchText = `Переключение аккаунта

Выберите аккаунт для входа:`;

    const keyboard = {
      inline_keyboard: [
        ...registeredAccounts.map(account => [
          { text: `${account.nickname}`, callback_data: `switch_to_${account.id}` }
        ]),
        [{ text: 'Назад', callback_data: 'additional_menu' }]
      ]
    };

    await bot.sendMessage(chatId, switchText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing account switcher: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении списка аккаунтов.');
  }
}

async function switchToAccount(chatId: number, telegramId: string, accountId: string) {
  try {
    const targetAccount = await storage.getBotUser(accountId);

    if (!targetAccount || targetAccount.telegramId !== telegramId || !targetAccount.isRegistered) {
      await bot.sendMessage(chatId, 'Аккаунт не найден или недоступен для переключения.');
      return;
    }

    await bot.sendMessage(chatId, `Переключение на аккаунт "${targetAccount.nickname}"!`);

    // Show main menu for switched account
    setTimeout(() => showMainMenu(chatId, targetAccount.nickname), 1000);
  } catch (error) {
    log(`Error switching accounts: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при переключении аккаунта.');
  }
}

async function handleDonateStars(chatId: number, callbackData: string) {
  let starsAmount = '';
  let hamsters = '';

  if (callbackData === 'donate_15_stars') {
    starsAmount = '15';
    hamsters = '60,000';
  } else if (callbackData === 'donate_25_stars') {
    starsAmount = '25';
    hamsters = '120,000';
  } else if (callbackData === 'donate_50_stars') {
    starsAmount = '50';
    hamsters = '180,000';
  }

  const donateInstructions = `⭐ Пожертвование ${starsAmount} звёзд

Вы выбрали: ${starsAmount} ⭐ = ${hamsters} хамяфков

📋 Инструкция по оплате:

1. Перейдите в личные сообщения с @cat10010
2. Отправьте ${starsAmount} звёзд администратору
3. Обязательно напишите ваш никнейм в боте
4. Дождитесь подтверждения и получения хамяфков

⚠️ ВАЖНО:
• Указывайте точный никнейм из профиля бота
• Не забудьте написать администратору после отправки звёзд
• Хамяфки будут зачислены после проверки платежа

💫 Спасибо за поддержку проекта!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '💬 Написать @cat10010', url: 'https://t.me/cat10010' }],
      [{ text: '↩️ Назад к вариантам', callback_data: 'donate_menu' }],
      [{ text: '🏠 В профиль', callback_data: 'back_to_profile' }]
    ]
  };

  await bot.sendMessage(chatId, donateInstructions, { reply_markup: keyboard });
}

async function showDonateMenu(chatId: number) {
  const donateText = `⭐ Пожертвования звёздами ⭐

Поддержите проект и получите хамяфки!

Выберите сумму пожертвования:

15 ⭐ = 60,000 хамяфков
25 ⭐ = 120,000 хамяфков
50 ⭐ = 180,000 хамяфков

💫 Как донатить:
1. Выберите нужную сумму ниже
2. Отправьте звёзды администратору @cat10010
3. Администратор выдаст вам хамяфки

⚠️ Важно: После отправки звёзд напишите администратору ваш никнейм в боте для получения хамяфков!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '15 ⭐ (60k хамяфков)', callback_data: 'donate_15_stars' }],
      [{ text: '25 ⭐ (120k хамяфков)', callback_data: 'donate_25_stars' }],
      [{ text: '50 ⭐ (180k хамяфков)', callback_data: 'donate_50_stars' }],
      [{ text: '💬 Связаться с @cat10010', url: 'https://t.me/cat10010' }],
      [{ text: '↩️ Назад к профилю', callback_data: 'back_to_profile' }]
    ]
  };

  await bot.sendMessage(chatId, donateText, { reply_markup: keyboard });
}

async function showReferralLink(chatId: number, user: BotUser) {
  try {
    let referralCode = user.referralCode;

    // Generate referral code if user doesn't have one
    if (!referralCode) {
      referralCode = await storage.generateReferralCode(user.id);
      if (!referralCode) {
        await bot.sendMessage(chatId, 'Произошла ошибка при создании реферальной ссылки.');
        return;
      }
    }

    const botUsername = (await bot.getMe()).username;
    const referralLink = `https://t.me/${botUsername}?start=${referralCode}`;

    const referralText = `Ваша реферальная ссылка

Приглашайте друзей и получайте 15000 хамяфков за каждого зарегистрированного пользователя!

Ваша ссылка:
${referralLink}`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к дополнительным настройкам', callback_data: 'additional_menu' }]
      ]
    };

    await bot.sendMessage(chatId, referralText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing referral link: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении реферальной ссылки.');
  }
}

// Helper functions for contact handling
async function saveContactToFile(user: BotUser, contact: any) {
  try {
    const contactsDir = join(process.cwd(), 'data');
    const contactsFile = join(contactsDir, 'contacts.json');

    // Ensure directory exists
    await fs.mkdir(contactsDir, { recursive: true });

    // Read existing contacts
    let contacts = [];
    try {
      const data = await fs.readFile(contactsFile, 'utf-8');
      contacts = JSON.parse(data);
    } catch (error) {
      // File doesn't exist, start with empty array
    }

    // Add new contact
    const contactData = {
      userId: user.id,
      telegramId: user.telegramId,
      nickname: user.nickname,
      phoneNumber: contact.phone_number,
      firstName: contact.first_name,
      lastName: contact.last_name || '',
      username: user.username,
      registrationDate: new Date().toISOString()
    };

    contacts.push(contactData);

    // Save contacts
    await fs.writeFile(contactsFile, JSON.stringify(contacts, null, 2), 'utf-8');
    log(`Contact saved for user ${user.nickname}: ${contact.phone_number}`);
  } catch (error) {
    log(`Error saving contact to file: ${error}`);
  }
}

async function notifyAdmin(user: BotUser, contact: any) {
  try {
    const adminMessage = `Новая регистрация в боте!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Номер телефона: ${contact.phone_number}
Имя: ${contact.first_name} ${contact.last_name || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new user: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin notification: ${error}`);
  }
}

async function notifyAdminNewUser(user: BotUser) {
  try {
    const adminMessage = `Новая регистрация в боте!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new user: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin new user notification: ${error}`);
  }
}

async function notifyAdminAccountDeletion(user: BotUser) {
  try {
    const adminMessage = `Удаление аккаунта!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Номер телефона: ${user.phoneNumber || 'Не указан'}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата удаления: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for account deletion: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin account deletion notification: ${error}`);
  }
}

async function notifyAdminNicknameChange(user: BotUser, newNickname: string) {
  try {
    const adminMessage = `Изменение никнейма!

Telegram ID: ${user.telegramId}
Старый никнейм: ${user.nickname}
Новый никнейм: ${newNickname}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for nickname change: ${user.nickname} -> ${newNickname}`);
  } catch (error) {
    log(`Error sending admin nickname change notification: ${error}`);
  }
}

async function notifyAdminContactChange(user: BotUser, contact: any) {
  try {
    const adminMessage = `Изменение контакта!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Старый номер: ${user.phoneNumber || 'Не указан'}
Новый номер: ${contact.phone_number}
Имя в контакте: ${contact.first_name} ${contact.last_name || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for contact change: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin contact change notification: ${error}`);
  }
}

async function notifyAdminError(operation: string, errorMessage: string, telegramId: string = 'Неизвестен') {
  try {
    const adminMessage = `Ошибка в боте!

Операция: ${operation}
Telegram ID: ${telegramId}
Ошибка: ${errorMessage}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin error notification sent: ${operation}`);
  } catch (error) {
    log(`Error sending admin error notification: ${error}`);
  }
}

// Функция для отправки обычных уведомлений администратору о событиях
async function notifyAllAdmins(message: string, keyboard?: any) {
  try {
    const options = keyboard ? { reply_markup: keyboard } : {};
    await bot.sendMessage(ADMIN_ID, message, options);
    log(`Admin notification sent: ${message.substring(0, 50)}...`);
  } catch (error) {
    log(`Error sending admin notification: ${error}`);
  }
}

async function notifyAdminReferralBonus(referrer: BotUser, newUser: BotUser) {
  try {
    const adminMessage = `Реферальный бонус выдан!

Пригласивший: ${referrer.nickname} (${referrer.telegramId})
Новый пользователь: ${newUser.nickname} (${newUser.telegramId})
Бонус: 15000 хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin referral bonus notification sent: ${referrer.nickname} -> ${newUser.nickname}`);
  } catch (error) {
    log(`Error sending admin referral bonus notification: ${error}`);
  }
}

// Earn menu functions
async function showEarnMenu(chatId: number, user: BotUser) {
  const earnText = `Заработок хамяфков

Выберите тип заданий:

Каналы - подписывайтесь на каналы и получайте хамяфки
Чаты - присоединяйтесь к чатам и зарабатывайте
Просмотр постов - просматривайте посты за 100-500 хамяфков
Реакции - ставьте реакции на посты за 600-1500 хамяфков`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Каналы', callback_data: 'earn_channels' }],
      [{ text: 'Чаты', callback_data: 'earn_chats' }],
      [{ text: 'Просмотр постов', callback_data: 'earn_post_views' }],
      [{ text: 'Реакции', callback_data: 'earn_reactions' }],
      [{ text: 'Назад', callback_data: 'back_to_main' }]
    ]
  };

  await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
}

async function showEarnChannels(chatId: number, user: BotUser) {
  try {
    const allTasks = await storage.getActiveAdTasks();

    // Filter channels created by other users
    const channelTasks = allTasks.filter(task =>
      task.creatorId !== user.id && task.type === 'channel'
    );

    if (channelTasks.length === 0) {
      await bot.sendMessage(chatId, `Каналы для подписки

Пока нет доступных каналов для заработка.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    // Filter out completed tasks
    const userSubscriptions = await storage.getUserAdSubscriptions(user.id);
    const completedTaskIds = userSubscriptions
      .filter(sub => sub.rewardClaimed)
      .map(sub => sub.taskId);

    const availableChannels = channelTasks.filter(task => !completedTaskIds.includes(task.id));

    if (availableChannels.length === 0) {
      await bot.sendMessage(chatId, `Каналы для подписки

Вы уже выполнили все доступные задания по каналам!
Заходите позже за новыми заданиями.`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Каналы для подписки

Доступные каналы:

`;

    const buttons = [];

    for (const task of availableChannels.slice(0, 10)) {
      const remainingSubscribers = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
      if (remainingSubscribers <= 0) continue;

      earnText += `${task.title}\n`;
      earnText += `Ссылка: ${task.link}\n`;
      earnText += `Награда: ${task.rewardPerSubscriber} хамяфков\n`;
      earnText += `Осталось мест: ${remainingSubscribers}\n\n`;

      // Fix URL format for button
      let taskUrl = task.link;
      if (taskUrl.startsWith('@')) {
        taskUrl = `https://t.me/${taskUrl.substring(1)}`;
      } else if (!taskUrl.startsWith('http')) {
        taskUrl = `https://t.me/${taskUrl}`;
      }

      buttons.push([
        { text: `+${task.rewardPerSubscriber}`, url: taskUrl },
        { text: 'Проверить', callback_data: `check_${task.id}` }
      ]);
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn channels: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке каналов.');
  }
}

async function showEarnPostViews(chatId: number, user: BotUser) {
  const availableTasks = await storage.getActiveAdTasks();
  const availablePostViews = availableTasks.filter(task =>
    task.type === 'post_view' &&
    task.creatorId !== user.id &&
    parseInt(task.remainingAmount || '0') > 0
  );

  let earnText = `Просмотр постов\n\nДоступные задания:\n\n`;

  if (availablePostViews.length === 0) {
    earnText += `Пока нет доступных заданий на просмотр постов.\n\nПроверьте позже!`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]
      ]
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
    return;
  }

  const buttons = [];

  for (const task of availablePostViews.slice(0, 10)) {
    const remainingViews = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
    if (remainingViews <= 0) continue;

    earnText += `${task.title}\n`;
    earnText += `Награда: ${task.rewardPerSubscriber} хамяфек\n`;
    earnText += `Осталось мест: ${remainingViews}\n\n`;

    buttons.push([
      { text: `+${task.rewardPerSubscriber}`, callback_data: `view_post_${task.id}` },
      { text: 'Следующий', callback_data: `next_post_${task.id}` }
    ]);
  }

  buttons.push([{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]);

  const keyboard = { inline_keyboard: buttons };

  await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
}

async function showEarnChats(chatId: number, user: BotUser) {
  try {
    const allTasks = await storage.getActiveAdTasks();

    // Filter chats created by other users
    const chatTasks = allTasks.filter(task =>
      task.creatorId !== user.id && task.type === 'chat'
    );

    if (chatTasks.length === 0) {
      await bot.sendMessage(chatId, `Чаты для вступления

Пока нет доступных чатов для заработка.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    // Filter out completed tasks
    const userSubscriptions = await storage.getUserAdSubscriptions(user.id);
    const completedTaskIds = userSubscriptions
      .filter(sub => sub.rewardClaimed)
      .map(sub => sub.taskId);

    const availableChats = chatTasks.filter(task => !completedTaskIds.includes(task.id));

    if (availableChats.length === 0) {
      await bot.sendMessage(chatId, `Чаты для вступления

Вы уже выполнили все доступные задания по чатам!
Заходите позже за новыми заданиями.`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Чаты для вступления

Доступные чаты:

`;

    const buttons = [];

    for (const task of availableChats.slice(0, 10)) {
      const remainingSubscribers = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
      if (remainingSubscribers <= 0) continue;

      earnText += `${task.title}\n`;
      earnText += `Ссылка: ${task.link}\n`;
      earnText += `Награда: ${task.rewardPerSubscriber} хамяфков\n`;
      earnText += `Осталось мест: ${remainingSubscribers}\n\n`;

      // Fix URL format for button
      let taskUrl = task.link;
      if (taskUrl.startsWith('@')) {
        taskUrl = `https://t.me/${taskUrl.substring(1)}`;
      } else if (!taskUrl.startsWith('http')) {
        taskUrl = `https://t.me/${taskUrl}`;
      }

      buttons.push([
        { text: `+${task.rewardPerSubscriber}`, url: taskUrl },
        { text: 'Проверить', callback_data: `check_${task.id}` }
      ]);
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn chats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке чатов.');
  }
}

async function subscribeToTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive || parseInt(task.remainingAmount || '0') < 600) {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    // Check if user already subscribed
    const existingSubscription = await storage.getAdSubscription(user.id, taskId);
    if (existingSubscription) {
      if (existingSubscription.rewardClaimed) {
        await bot.sendMessage(chatId, 'Вы уже выполнили это задание!');
        return;
      }

      // Allow re-checking
      await showSubscriptionCheck(chatId, user, task);
      return;
    }

    // Create new subscription record
    await storage.createAdSubscription({
      userId: user.id,
      taskId: taskId,
      subscribed: false,
      rewardClaimed: false,
      subscribedAt: null
    });

    await showSubscriptionInstructions(chatId, user, task);
  } catch (error) {
    log(`Error subscribing to task: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при подписке на задание.');
  }
}

async function showSubscriptionInstructions(chatId: number, user: BotUser, task: AdTask) {
  const typeText = task.type === 'channel' ? 'канал' : 'чат';

  const instructionText = `Подписка на ${typeText}

${task.title}
Награда: ${task.rewardPerSubscriber} хамяфков

Инструкция:
1. Нажмите кнопку ниже для перехода
2. Подпишитесь на ${typeText}
3. Вернитесь сюда и нажмите "Проверить"

⚠️ ВАЖНО: Не отписывайтесь в течение 7 дней после получения награды! Иначе получите штраф 2000 хамяфков!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: `Перейти к ${typeText}`, url: task.link }],
      [{ text: 'Проверить', callback_data: `check_${task.id}` }],
      [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
    ]
  };

  await bot.sendMessage(chatId, instructionText, { reply_markup: keyboard });
}

async function showSubscriptionCheck(chatId: number, user: BotUser, task: AdTask) {
  const typeText = task.type === 'channel' ? 'канал' : 'чат';

  const checkText = `Проверка подписки

Ссылка: ${task.link}

Если вы уже подписались, нажмите "Проверить подписку"`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Проверить подписку', callback_data: `check_${task.id}` }],
      [{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]
    ]
  };

  await bot.sendMessage(chatId, checkText, { reply_markup: keyboard });
}

async function viewPost(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive || task.type !== 'post_view') {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    // Check if user already viewed this post
    const existingSubscription = await storage.getAdSubscription(user.id, taskId);
    if (existingSubscription?.rewardClaimed) {
      await bot.sendMessage(chatId, 'Вы уже просмотрели этот пост!');
      return;
    }

    // Check if task still has budget
    const rewardAmount = parseInt(task.rewardPerSubscriber || '100');
    if (parseInt(task.remainingAmount || '0') < rewardAmount) {
      await bot.sendMessage(chatId, 'К сожалению, бюджет этого задания исчерпан.');
      return;
    }

    // Forward or send the post content
    if (task.channelId && task.messageId) {
      try {
        // Try to forward the original message
        await bot.forwardMessage(chatId, task.channelId, parseInt(task.messageId));
      } catch (error) {
        // If forward fails, send the text content
        await bot.sendMessage(chatId, task.postMessage || 'Содержимое поста недоступно');
      }
    } else {
      // Send the saved post message
      await bot.sendMessage(chatId, task.postMessage || 'Содержимое поста недоступно');
    }

    // Wait 2 seconds as requested
    setTimeout(async () => {
      // Reward the user after 2 seconds
      if (!existingSubscription) {
        // Create subscription record
        await storage.createAdSubscription({
          userId: user.id,
          taskId: taskId,
          subscribed: true,
          rewardClaimed: true,
          subscribedAt: new Date().toISOString()
        });
      } else {
        // Update existing subscription
        await storage.updateAdSubscription(existingSubscription.id, {
          subscribed: true,
          rewardClaimed: true,
          subscribedAt: new Date().toISOString()
        });
      }

      // Give reward to user
      await storage.addHamsters(user.id, rewardAmount);

      // Update task statistics
      const newViewsGot = parseInt(task.subscribersGot || '0') + 1;
      const newRemainingAmount = parseInt(task.remainingAmount || '0') - rewardAmount;

      await storage.updateAdTask(taskId, {
        subscribersGot: newViewsGot.toString(),
        remainingAmount: newRemainingAmount.toString(),
        isActive: newRemainingAmount > 0
      });

      // Notify task creator
      const taskCreator = await storage.getBotUser(task.creatorId);
      if (taskCreator) {
        await bot.sendMessage(taskCreator.telegramId,
          `Новый просмотр поста!\n\n` +
          `${task.title}\n` +
          `Просмотров: ${newViewsGot}/${task.subscribersNeeded}\n` +
          `Остаток бюджета: ${newRemainingAmount} хамяфков`
        );
      }

      // Show next post automatically after 2 seconds
      setTimeout(() => {
        showEarnPostViews(chatId, user);
      }, 1000);

    }, 2000); // 2 second delay as requested

  } catch (error) {
    log(`Error viewing post: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при просмотре поста.');
  }
}

async function showNextPost(chatId: number, user: BotUser, currentTaskId: string) {
  // Simply show the post views menu again
  await showEarnPostViews(chatId, user);
}

async function checkSubscription(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive) {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    let subscription = await storage.getAdSubscription(user.id, taskId);
    if (!subscription) {
      // Create subscription automatically when user checks for the first time
      subscription = await storage.createAdSubscription({
        userId: user.id,
        taskId: taskId,
        subscribed: false,
        rewardClaimed: false,
        subscribedAt: null
      });
    }

    if (subscription.rewardClaimed) {
      await bot.sendMessage(chatId, 'Вы уже получили награду за это задание!');
      return;
    }

    // Check if task still has budget
    const rewardAmount = parseInt(task.rewardPerSubscriber || '600');
    if (parseInt(task.remainingAmount || '0') < rewardAmount) {
      await bot.sendMessage(chatId, 'К сожалению, бюджет этого задания исчерпан.');
      return;
    }

    // Real subscription check via Telegram API
    const subscriptionResult = await checkRealSubscription(user.telegramId, task.link);

    if (subscriptionResult.error) {
      await bot.sendMessage(chatId,
        `⚠️ Ошибка проверки подписки\n\n` +
        `Произошла временная ошибка при проверке подписки. Попробуйте еще раз через несколько минут.`
      );
      return;
    }

    if (subscriptionResult.subscribed) {
      // Update subscription record
      await storage.updateAdSubscription(subscription.id, {
        subscribed: true,
        rewardClaimed: true,
        subscribedAt: new Date().toISOString()
      });

      // Give reward to user
      await storage.addHamsters(user.id, rewardAmount);

      // Update task statistics
      const newSubscribersGot = parseInt(task.subscribersGot || '0') + 1;
      const newRemainingAmount = parseInt(task.remainingAmount || '0') - rewardAmount;

      await storage.updateAdTask(taskId, {
        subscribersGot: newSubscribersGot.toString(),
        remainingAmount: newRemainingAmount.toString(),
        isActive: newRemainingAmount > 0
      });

      // Schedule unsubscribe check in 7 days with 2000 hamsters penalty
      await scheduleUnsubscribeCheck(user.id, taskId, rewardAmount, 2000);

      // Notify task creator
      const taskCreator = await storage.getBotUser(task.creatorId);
      if (taskCreator) {
        await bot.sendMessage(taskCreator.telegramId,
          `Новый подписчик на ваш ${task.type === 'channel' ? 'канал' : 'чат'}!\n\n` +
          `${task.title}\n` +
          `Подписчиков: ${newSubscribersGot}/${task.subscribersNeeded}\n` +
          `Остаток бюджета: ${newRemainingAmount} хамяфков`
        );
      }

      await bot.sendMessage(chatId,
        `Поздравляем!\n\n` +
        `Подписка подтверждена ✅\n` +
        `Вы получили ${rewardAmount} хамяфков!\n\n` +
        `⚠️ ВАЖНО: Если вы отпишетесь в течение 7 дней после получения награды, с вас будет списано 2000 хамяфков в качестве штрафа!\n\n` +
        `Спасибо за участие!`
      );

      // Show earn menu again
      setTimeout(() => showEarnMenu(chatId, user), 2000);
    } else {
      await bot.sendMessage(chatId,
        `❌ Подписка не найдена\n\n` +
        `Пожалуйста, убедитесь что вы:\n` +
        `1. Перешли по ссылке\n` +
        `2. Подписались на ${task.type === 'channel' ? 'канал' : 'чат'}\n` +
        `3. Не отписались после подписки\n\n` +
        `Попробуйте еще раз через несколько минут.`
      );
    }
  } catch (error) {
    log(`Error checking subscription: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при проверке подписки.');
  }
}

// Advertise menu functions
async function showAdvertiseMenu(chatId: number, user: BotUser) {
  const menuText = `Реклама

Выберите тип для рекламы:

Канал/Чат: от 600 до 2000 хамяфек за подписчика
Просмотр постов: от 100 до 500 хамяфек за просмотр
Реакции: от 600 до 1500 хамяфек за реакцию`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Рекламировать канал', callback_data: 'advertise_channel' }],
      [{ text: 'Рекламировать чат', callback_data: 'advertise_chat' }],
      [{ text: 'Просмотр постов', callback_data: 'advertise_post_view' }],
      [{ text: 'Реклама реакций', callback_data: 'advertise_reaction' }],
      [{ text: 'Назад в главное меню', callback_data: 'back_to_main' }]
    ]
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function startPostViewAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_post_view'
  });

  const postText = `Просмотр постов

Отправьте ссылку на ваш канал откуда будет пересылаться пост:

• @channel_name
• https://t.me/channel_name

Пример: @my_channel

ВАЖНО: Не нужны права администратора. Просто отправьте ссылку на канал.`;

  await bot.sendMessage(chatId, postText);
}

async function startChannelAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_ad_channel'
  });

  const channelText = `Реклама канала

ВАЖНО: Добавьте бота в ваш канал и сделайте его администратором, чтобы он мог проверять подписки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`;

  await bot.sendMessage(chatId, channelText);
}

async function startChatAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_ad_chat'
  });

  const chatText = `Реклама чата

ВАЖНО: Добавьте бота в ваш чат и сделайте его администратором, чтобы он мог проверять подписки!

Отправьте ссылку на ваш чат в формате:
• @chat_name
• https://t.me/chat_name

Пример: @my_chat`;

  await bot.sendMessage(chatId, chatText);
}

async function startReactionAd(chatId: number, user: BotUser) {
  const reactionText = `Реклама реакций

Выберите тип задания на реакцию:

1. Любая реакция - пользователи ставят любую реакцию на ваше сообщение
2. Реакция на фото - пользователи ставят реакцию на ваше фото

Цена: от 600 до 1500 хамяфков за реакцию`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Любая реакция', callback_data: 'reaction_type_1' }],
      [{ text: 'Реакция на фото', callback_data: 'reaction_type_2' }],
      [{ text: 'Назад', callback_data: 'back_to_advertise' }]
    ]
  };

  await bot.sendMessage(chatId, reactionText, { reply_markup: keyboard });
}

async function handleReactionType(chatId: number, user: BotUser, reactionType: number) {
  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ type: 'reaction', reactionType }),
    registrationStep: reactionType === 1 ? 'creating_reaction_ad' : 'awaiting_reaction_link'
  });

  if (reactionType === 1) {
    // Type 1: Any reaction on message
    const messageText = `Любая реакция на сообщение

Отправьте ссылку на сообщение, на которое нужно поставить реакцию.

Формат ссылки:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123

Эту ссылку получите, нажав "Поделиться" на нужном сообщении в Telegram.`;

    await bot.sendMessage(chatId, messageText);
  } else {
    // Type 2: Reaction on photo - first ask for link where photo will be posted
    const linkText = `Реакция на фото

Сначала отправьте ссылку на пост, где будет размещено ваше фото.

Формат ссылки:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123

Эту ссылку получите, нажав "Поделиться" на нужном сообщении в Telegram.

После этого вы сможете отправить фото.`;

    await bot.sendMessage(chatId, linkText);
  }
}

async function handleReactionAdInput(chatId: number, user: BotUser, input: string) {
  const adInfo = JSON.parse(user.password || '{}');

  // Handle message link for both types of reactions
  if (adInfo.reactionType !== 1 && adInfo.reactionType !== 2) return;

  // Validate message link format
  const linkPattern = /^https:\/\/t\.me\/([^\/]+)\/(\d+)$/;
  const match = input.match(linkPattern);

  if (!match) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку в формате:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123`);
    return;
  }

  const channelName = match[1];
  const messageId = match[2];

  const nextStep = adInfo.reactionType === 1 ? 'awaiting_reaction_price' : 'awaiting_reaction_photo';

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      messageLink: input,
      channelName: channelName,
      messageId: messageId
    }),
    registrationStep: nextStep
  });

  if (adInfo.reactionType === 1) {
    await bot.sendMessage(chatId, `Ссылка на сообщение принята!

Канал: @${channelName}
Сообщение: ${messageId}

Укажите цену за реакцию (от 600 до 1500 хамяфков):`);
  } else {
    await bot.sendMessage(chatId, `Ссылка на пост принята!

Канал: @${channelName}
Сообщение: ${messageId}

Теперь отправьте фото, на которое пользователи будут ставить реакцию.`);
  }
}

async function handleReactionPhotoInput(chatId: number, user: BotUser, msg: any) {
  if (!msg.photo) {
    await bot.sendMessage(chatId, 'Пожалуйста, отправьте фото.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const photoFileId = msg.photo[msg.photo.length - 1].file_id;

  // Send the photo back for confirmation
  await bot.sendPhoto(chatId, photoFileId, {
    caption: 'Фото получено! Это фото будет использоваться для задания на реакцию.'
  });

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, photoFileId }),
    registrationStep: 'awaiting_reaction_price'
  });

  await bot.sendMessage(chatId, `Фото сохранено!

Теперь укажите цену за реакцию (от 600 до 1500 хамяфков):`);
}


async function handleReactionPriceInput(chatId: number, user: BotUser, priceText: string) {
  const price = parseInt(priceText);

  if (isNaN(price) || price < 600 || price > 1500) {
    await bot.sendMessage(chatId, 'Неверная цена! Укажите цену от 600 до 1500 хамяфков.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, price }),
    registrationStep: 'awaiting_reaction_count'
  });

  await bot.sendMessage(chatId, `Цена за реакцию: ${price} хамяфков.

Сколько реакций вам нужно? (минимум 1):`);
}

async function handleReactionCountInput(chatId: number, user: BotUser, countText: string) {
  const count = parseInt(countText);

  if (isNaN(count) || count < 1) {
    await bot.sendMessage(chatId, 'Неверное количество реакций! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 600;
  const totalCost = count * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalCost > userBalance) {
    await bot.sendMessage(chatId,
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalCost} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalCost - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, count, totalCost }),
    registrationStep: 'awaiting_reaction_proof'
  });

  let confirmationMessage = `Подтверждение рекламы реакций\n\n`;
  confirmationMessage += `Тип: ${adInfo.reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}\n`;
  if (adInfo.photoFileId) {
    confirmationMessage += `Фото: [Прикреплено]\n`;
    await bot.sendPhoto(chatId, adInfo.photoFileId, {
      caption: 'Фото для задания'
    });
  }
  confirmationMessage += `Цена за реакцию: ${price} хамяфков\n`;
  confirmationMessage += `Количество реакций: ${count}\n`;
  confirmationMessage += `Общая стоимость: ${totalCost} хамяфков\n\n`;
  confirmationMessage += `Средства (${totalCost} хамяфков) будут списаны с вашего баланса после подтверждения.\n\n`;
  confirmationMessage += `Вам нужно будет предоставить доказательства выполнения задания (скриншот с реакцией).`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать задание', callback_data: 'confirm_reaction_ad' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmationMessage, { reply_markup: keyboard });
}

async function confirmReactionAd(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.reactionType || !adInfo.count || !adInfo.totalCost) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalCost = parseInt(adInfo.totalCost);

    if (totalCost > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalCost);

    // Create the reaction ad task
    const newTask = await storage.createReactionTask({
      creatorId: user.id,
      type: adInfo.reactionType,
      photoFileId: adInfo.photoFileId,
      messageLink: adInfo.messageLink,
      channelName: adInfo.channelName,
      messageId: adInfo.messageId,
      pricePerReaction: adInfo.price.toString(),
      reactionsNeeded: adInfo.count.toString(),
      reactionsGot: '0',
      totalCost: adInfo.totalCost.toString(),
      status: 'active',
      createdAt: new Date().toISOString()
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalCost;

    await bot.sendMessage(chatId,
      `✅ Задание на реакцию создано!\n\n` +
      `Тип: ${adInfo.reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}\n` +
      `Цена за реакцию: ${adInfo.price} хамяфков\n` +
      `Нужно реакций: ${adInfo.count}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание отправлено на проверку. Вы получите уведомление после одобрения.`
    );

    // Notify admin for review
    await notifyAdminReactionTaskForReview(user, newTask, adInfo.reactionType);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming reaction ad: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании задания.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function viewReactionPhoto(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task || !task.photoFileId) {
      await bot.sendMessage(chatId, 'Фото для этого задания не найдено.');
      return;
    }

    const photoText = `📷 Фото для реакции

Поставьте реакцию на это фото и сделайте скриншот!

Награда: ${task.pricePerReaction} хамяфков`;

    const keyboard = {
      inline_keyboard: [
        [{ text: `📸 Отправить скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${taskId}` }],
        [{ text: '↩️ Назад к заданиям', callback_data: 'earn_reactions' }]
      ]
    };

    await bot.sendPhoto(chatId, task.photoFileId, {
      caption: photoText,
      reply_markup: keyboard
    });
  } catch (error) {
    log(`Error in viewReactionPhoto: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке фото.');
  }
}

async function uploadReactionProof(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task) {
      await bot.sendMessage(chatId, 'Задание не найдено.');
      return;
    }

    await storage.updateBotUser(user.id, {
      registrationStep: `awaiting_reaction_proof_${taskId}`
    });

    let proofText = `Отправка доказательства реакции\n\n`;

    if (task.messageLink) {
      proofText += `Ссылка на пост:\n${task.messageLink}\n\n`;
      proofText += `Инструкция:\n`;
      proofText += `1. Перейдите по ссылке выше\n`;
      proofText += `2. Поставьте любую реакцию под постом\n`;
      proofText += `3. Сделайте скриншот с вашей реакцией\n`;
      proofText += `4. Отправьте скриншот сюда как фото\n\n`;
      proofText += `Важно: На скриншоте должна быть видна ваша реакция`;
    } else if (task.photoFileId) {
      proofText += `Поставьте реакцию на фото выше!\n\n`;
      proofText += `Инструкция:\n`;
      proofText += `1. Нажмите на реакцию под фото выше\n`;
      proofText += `2. Выберите любую реакцию\n`;
      proofText += `3. Сделайте скриншот с вашей реакцией\n`;
      proofText += `4. Отправьте скриншот сюда как фото\n\n`;
      proofText += `Важно: На скриншоте должна быть видна ваша реакция`;
    } else {
      proofText += `Отправьте скриншот с вашей реакцией как фото.\n\n`;
    }

    proofText += `\nНаграда: ${task.pricePerReaction} хамяфков`;

    const keyboard = task.messageLink ? {
      inline_keyboard: [
        [{ text: 'Открыть пост для реакции', url: task.messageLink }]
      ]
    } : undefined;

    await bot.sendMessage(chatId, proofText, keyboard ? { reply_markup: keyboard } : undefined);
  } catch (error) {
    log(`Error in uploadReactionProof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
  }
}

async function handleReactionProofInput(chatId: number, user: BotUser, msg: any) {
  const registrationStep = user.registrationStep;
  const taskIdMatch = registrationStep?.match(/^awaiting_reaction_proof_([a-zA-Z0-9-]+)$/);

  if (!taskIdMatch) {
    await bot.sendMessage(chatId, 'Ошибка в шаге регистрации. Попробуйте снова.');
    return;
  }

  const taskId = taskIdMatch[1];

  // Check if message contains photo
  if (!msg.photo || msg.photo.length === 0) {
    await bot.sendMessage(chatId, `Пожалуйста, отправьте скриншот в виде фото!

Инструкция:
1. Сделайте скриншот с вашей реакцией
2. Отправьте его как фото (не как файл)

Попробуйте еще раз.`);
    return;
  }

  const photoFileId = msg.photo[msg.photo.length - 1].file_id;

  try {
    // Check if user already submitted proof for this task
    const existingProof = await storage.getReactionProofByUserAndTask(user.id, taskId);

    if (existingProof && existingProof.status === 'pending') {
      await bot.sendMessage(chatId, 'Вы уже отправили доказательство для этого задания. Ожидайте проверки.');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    const proof = await storage.createReactionProof({
      taskId,
      userId: user.id,
      proofPhotoId: photoFileId,
      status: 'pending',
      createdAt: new Date().toISOString()
    });

    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const task = await storage.getReactionTask(taskId);

    await bot.sendMessage(chatId, `Скриншот получен и отправлен владельцу задания!

Ожидайте проверки. Владелец задания рассмотрит ваше доказательство.

Что дальше:
• Если одобрит - вы получите ${task?.pricePerReaction || 600} хамяфков
• Если отклонит - вы сможете подать апелляцию
• Если нет ответа 24 часа - автоматически получите 2000 хамяфков компенсации

Спасибо за участие!`);

    // Notify task owner for review
    await notifyTaskOwnerForReactionReview(user, taskId, photoFileId, proof.id);

    // Notify admin about new proof
    await notifyAdminReactionProofForReview(user, taskId, photoFileId, proof.id);

    // Schedule auto-compensation after 24 hours
    await scheduleAutoCompensation(proof.id, user.id, 2000);

    log(`Reaction proof submitted: user ${user.nickname}, task ${taskId}, proof ${proof.id}`);

  } catch (error) {
    log(`Error uploading reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отправке скриншота. Попробуйте еще раз.');
  }
}

async function reviewReactionProof(chatId: number, user: BotUser, proofId: string, action: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof || proof.status !== 'pending') {
      await bot.sendMessage(chatId, 'Доказательство не найдено или уже обработано.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: action });

    if (action === 'approved') {
      // Award hamsters to the user who submitted the proof
      const awardedHamsters = parseInt(task.pricePerReaction || '600');
      await storage.addHamsters(proof.userId, awardedHamsters);

      // Increment reactionsGot for the task
      const newReactionsGot = parseInt(task.reactionsGot || '0') + 1;
      await storage.updateReactionTask(proof.taskId, { reactionsGot: newReactionsGot.toString() });

      // Check if task is completed
      if (newReactionsGot >= parseInt(task.reactionsNeeded || '0')) {
        await storage.updateReactionTask(proof.taskId, { status: 'completed' });
      }

      // Notify user
      const proofUser = await storage.getBotUser(proof.userId);
      if (proofUser) {
        await bot.sendMessage(proofUser.telegramId,
          `✅ Ваше доказательство одобрено!\n\n` +
          `Получено: ${awardedHamsters} хамяфков\n` +
          `Спасибо за выполнение задания!`
        );
      }

      await bot.sendMessage(chatId, '✅ Доказательство одобрено! Пользователь получил ' + awardedHamsters + ' хамяфков.');

      log(`Reaction proof approved: ${proofId} by task owner ${user.nickname}`);
    } else if (action === 'rejected') {
      // Notify user with appeal option
      const appealText = `❌ Ваше доказательство отклонено владельцем задания.

🔄 Вы можете подать апелляцию, если считаете, что задание выполнено правильно.

При подаче апелляции ваше доказательство будет рассмотрено администратором.`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '📝 Подать апелляцию', callback_data: `appeal_proof_${proofId}` }],
          [{ text: '❌ Закрыть', callback_data: 'close_appeal' }]
        ]
      };

      const proofUser = await storage.getBotUser(proof.userId);
      if (proofUser) {
        await bot.sendMessage(proofUser.telegramId, appealText, { reply_markup: keyboard });
      }

      await bot.sendMessage(chatId, '❌ Доказательство отклонено. Пользователь уведомлен.');

      log(`Reaction proof rejected: ${proofId} by task owner ${user.nickname}`);
    }
  } catch (error) {
    log(`Error reviewing reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при проверке доказательства.');
  }
}

async function showEarnReactions(chatId: number, user: BotUser) {
  try {
    const reactionTasks = await storage.getPendingReactionTasks(user.id);

    // Filter out completed tasks and tasks with no remaining reactions
    const availableTasks = reactionTasks.filter(task => {
      const remainingReactions = parseInt(task.reactionsNeeded || '0') - parseInt(task.reactionsGot || '0');
      const hasRemainingBudget = parseInt(task.totalCost || '0') > 0;
      return remainingReactions > 0 && hasRemainingBudget && task.status === 'active';
    });

    if (availableTasks.length === 0) {
      await bot.sendMessage(chatId, `Задания на реакции

Пока нет доступных заданий.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Задания на реакции

Доступные задания для заработка:

`;

    const buttons = [];

    for (const task of availableTasks.slice(0, 10)) {
      const remainingReactions = parseInt(task.reactionsNeeded || '0') - parseInt(task.reactionsGot || '0');

      earnText += `💰 Награда: ${task.pricePerReaction} хамяфков\n`;
      earnText += `📊 Осталось мест: ${remainingReactions}\n`;
      earnText += `\n`;

      const proofExists = await storage.hasReactionProofForUser(user.id, task.id);

      if (task.messageLink) {
        // For message link tasks - button to go to post and upload proof
        if (!proofExists) {
          buttons.push([
            { text: `Поставить реакцию`, url: task.messageLink },
            { text: `Скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      } else if (task.photoFileId) {
        // For photo tasks - button to view photo
        if (!proofExists) {
          buttons.push([
            { text: 'Посмотреть фото', callback_data: `view_reaction_photo_${task.id}` }
          ]);
          buttons.push([
            { text: `Отправить скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      } else {
        // Fallback for old tasks
        if (!proofExists) {
          buttons.push([
            { text: `Выполнить (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      }

      // Add separator between tasks if there are more tasks
      if (availableTasks.indexOf(task) < availableTasks.length - 1) {
        earnText += `---\n\n`;
      }
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn reactions: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке заданий на реакции.');
  }
}


// Utility functions
function isValidTelegramLink(link: string): boolean {
  const patterns = [
    /^@[a-zA-Z0-9_]{5,32}$/,
    /^https:\/\/t\.me\/[a-zA-Z0-9_]{5,32}$/
  ];

  return patterns.some(pattern => pattern.test(link));
}

function extractTitleFromLink(link: string): string {
  if (link.startsWith('@')) {
    return link;
  }

  const match = link.match(/t\.me\/([a-zA-Z0-9_]+)/);
  return match ? `@${match[1]}` : link;
}

async function notifyAdminAdCreated(user: BotUser, adInfo: any, title: string) {
  try {
    const typeText = adInfo.type === 'channel' ? 'канал' : 'чат';

    const adminMessage = `Создана новая реклама!

Пользователь: ${user.nickname} (${user.telegramId})
Тип: ${typeText}
Ссылка: ${adInfo.link}
Название: ${title}
Общая сумма: ${adInfo.totalAmount} хамяфек
Цена за подписчика: ${adInfo.price} хамяфек
Цель подписчиков: ${adInfo.subscribers}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new ad: ${title} by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin ad notification: ${error}`);
  }
}

async function notifyAdminPostViewAdCreated(user: BotUser, adInfo: any) {
  try {
    const adminMessage = `Создана новая реклама просмотра постов!

Пользователь: ${user.nickname} (${user.telegramId})
Канал: ${adInfo.title}
Ссылка: ${adInfo.channelLink}
Цена за просмотр: ${adInfo.price} хамяфек
Количество просмотров: ${adInfo.views}
Общая сумма: ${adInfo.totalAmount} хамяфек
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new post view ad by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin post view ad notification: ${error}`);
  }
}

async function notifyAdminReactionTaskForReview(user: BotUser, task: any, reactionType: number) {
  try {
    const adminMessage = `Новое задание на реакцию для проверки!

Автор: ${user.nickname} (${user.telegramId})
Тип: ${reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}
Цена: ${task.pricePerReaction} хамяфков
Нужно: ${task.reactionsNeeded} реакций
Общая стоимость: ${task.totalCost} хамяфков
Фото: ${task.photoFileId ? 'Прикреплено' : 'Нет'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Проверить', callback_data: `review_reaction_proof_approve_${task.id}_${user.id}` }], // Dummy proofId and userId for admin review
        [{ text: 'Отклонить', callback_data: `review_reaction_proof_reject_${task.id}_${user.id}` }]
      ]
    };

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction task review by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin reaction task review notification: ${error}`);
  }
}

async function notifyAdminReactionProofForReview(user: BotUser, taskId: string, proofPhotoId: string, proofId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    const adminMessage = `Новое доказательство реакции для проверки!

Пользователь: ${user.nickname} (${user.telegramId})
Задание: ${task?.title || `ID: ${taskId}`}
Награда: ${task?.pricePerReaction || 600} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}

Отправьте /admin_menu для проверки доказательств`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction proof review by ${user.nickname} for task ${taskId}`);
  } catch (error) {
    log(`Error sending admin reaction proof review notification: ${error}`);
  }
}

async function notifyAdminReactionProofReview(adminUser: BotUser, task: any, proof: any, action: string, awardedHamsters: number) {
  try {
    const adminMessage = `Проверка доказательства реакции завершена!

Администратор: ${adminUser.nickname} (${adminUser.telegramId})
Пользователь: ${proof.userId}
Задание: ${task.title || `ID: ${task.id}`}
Действие: ${action === 'approve' ? 'Одобрено' : 'Отклонено'}
Награждено: ${awardedHamsters} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction proof review result: ${action} for user ${proof.userId} on task ${task.id}`);
  } catch (error) {
    log(`Error sending admin reaction proof review result notification: ${error}`);
  }
}

// Real subscription check function
async function checkBotAdminRights(link: string): Promise<{ isAdmin: boolean; error: boolean; message?: string }> {
  try {
    // Extract channel/chat username from link
    let chatUsername = link;
    if (chatUsername.includes('t.me/')) {
      chatUsername = '@' + chatUsername.split('t.me/')[1];
    }

    // Extract bot ID from token (format: "bot_id:token")
    const botId = BOT_TOKEN.split(':')[0];

    // Get bot's own member info
    const botMember = await bot.getChatMember(chatUsername, parseInt(botId));

    // Bot must be administrator or creator to track subscriptions
    const isAdmin = ['administrator', 'creator'].includes(botMember.status);

    if (!isAdmin) {
      return { 
        isAdmin: false, 
        error: false, 
        message: 'Бот не является администратором в этом канале/чате. Добавьте бота в качестве администратора для отслеживания подписок.'
      };
    }

    return { isAdmin: true, error: false };
  } catch (error: any) {
    log(`Error checking bot admin rights: ${error}`);
    return { 
      isAdmin: false, 
      error: true, 
      message: 'Не удалось проверить права бота. Убедитесь, что бот добавлен в канал/чат как администратор.'
    };
  }
}

async function checkRealSubscription(telegramId: string, link: string): Promise<{ subscribed: boolean; error: boolean }> {
  try {
    // Extract channel/chat username from link
    let chatUsername = link;
    if (chatUsername.includes('t.me/')) {
      chatUsername = '@' + chatUsername.split('t.me/')[1];
    }

    // Check if user is member of the channel/chat
    const chatMember = await bot.getChatMember(chatUsername, parseInt(telegramId));

    // User is subscribed if they are member, administrator, or creator
    const isSubscribed = ['member', 'administrator', 'creator'].includes(chatMember.status);
    return { subscribed: isSubscribed, error: false };
  } catch (error: any) {
    // Don't log every single error - too spammy
    // Only log if it's not a "chat not found" error
    if (!error.message?.includes('chat not found')) {
      log(`Error checking real subscription: ${error}`);
    }
    return { subscribed: false, error: true }; // Indicate this was an error, not unsubscription
  }
}

// Schedule unsubscribe check in 7 days
async function scheduleUnsubscribeCheck(userId: string, taskId: string, rewardAmount: number, penaltyAmount: number = 2000) {
  // Check if penalty check already exists for this user and task
  const existingCheck = await storage.getPenaltyCheckByUserAndTask(userId, taskId);
  if (existingCheck) {
    log(`Penalty check already exists for user ${userId}, task ${taskId}, skipping creation`);
    return;
  }

  // Store penalty check data
  const penaltyCheck = {
    userId,
    taskId,
    rewardAmount: rewardAmount.toString(),
    penaltyAmount: penaltyAmount.toString(),
    checkDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), // 7 days from now
    checked: false,
    penaltyApplied: false,
    createdAt: new Date().toISOString()
  };

  // Save to storage
  await storage.createPenaltyCheck(penaltyCheck);

  log(`Scheduled penalty check for user ${userId}, task ${taskId} in 7 days with ${penaltyAmount} hamsters penalty`);
}

// Function to check all pending penalties (check every 3 seconds)
async function checkPendingPenalties() {
  try {
    const pendingChecks = await storage.getPendingPenaltyChecks();

    for (const check of pendingChecks) {
      // Skip if penalty was already applied
      if (check.penaltyApplied) {
        await storage.updatePenaltyCheck(check.id, { checked: true });
        continue;
      }

      const user = await storage.getBotUser(check.userId);
      const task = await storage.getAdTask(check.taskId);

      if (!user || !task) {
        // Mark as checked if user/task not found
        await storage.updatePenaltyCheck(check.id, { checked: true });
        continue;
      }

      // Check if penalty period has expired
      const checkDate = new Date(check.checkDate);
      const now = new Date();

      if (now >= checkDate) {
        // Period expired - no more penalty risk
        log(`7-day penalty period expired for user ${user.nickname}, task ${task.title} - no penalty will be applied`);
        await storage.updatePenaltyCheck(check.id, { checked: true });
      } else {
        // Still within penalty period - check if user is subscribed
        const subscriptionResult = await checkRealSubscription(user.telegramId, task.link);

        if (subscriptionResult.error) {
          // Network or API error - skip this check and try again later
          log(`Skipping penalty check for user ${user.nickname} due to network error`);
          continue;
        }

        if (!subscriptionResult.subscribed) {
          // User actually unsubscribed within penalty period - apply penalty immediately
          const currentHamsters = parseInt(user.hamsters || '0');
          const penaltyAmount = parseInt(check.penaltyAmount);
          const newBalance = Math.max(0, currentHamsters - penaltyAmount);

          await storage.updateBotUser(user.id, {
            hamsters: newBalance.toString()
          });

          // Notify user about penalty
          await bot.sendMessage(user.telegramId,
            `❌ ШТРАФ ПРИМЕНЕН ❌\n\n` +
            `Вы отписались от ${task.type === 'channel' ? 'канала' : 'чата'}: ${task.title}\n\n` +
            `💸 Списано ${penaltyAmount} хамяфков\n` +
            `💰 Текущий баланс: ${newBalance} хамяфков\n\n` +
            `⚠️ Не отписывайтесь в течение 7 дней после получения награды!`
          );

          // Notify admin about penalty
          await notifyAdminPenalty(user.nickname || user.telegramId, user.telegramId, penaltyAmount.toString(), `Отписка от ${task.type === 'channel' ? 'канала' : 'чата'}: ${task.title}`);

          log(`Penalty applied: ${penaltyAmount} hamsters deducted from user ${user.nickname} for task ${task.title} (unsubscribed within 7 days)`);

          // Mark as penalty applied and completed
          await storage.updatePenaltyCheck(check.id, {
            checked: true,
            penaltyApplied: true
          });
        }
        // If still subscribed within penalty period, continue monitoring
      }
    }
  } catch (error) {
    log(`Error checking pending penalties: ${error}`);
  }
}



// Balance check function
async function handleBalanceCheck(msg: any) {
  try {
    const userId = msg.from?.id.toString();
    const chatId = msg.chat.id;

    if (!userId) {
      return;
    }

    // Get user from storage
    const user = await storage.getBotUserByTelegramId(userId);

    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const balance = parseInt(user.hamsters || '0');

    await bot.sendMessage(chatId, `${user.nickname}, ваш баланс: ${balance} хамяфков`, {
      reply_to_message_id: msg.message_id
    });

    log(`Balance check for user ${user.nickname}: ${balance} hamsters`);
  } catch (error: any) {
    log(`Error handling balance check: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при проверке баланса.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Hamsters transfer function
async function handleHamstersTransfer(msg: any) {
  try {
    const senderId = msg.from?.id.toString();
    const receiverId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';
    const chatId = msg.chat.id;

    if (!senderId || !receiverId || senderId === receiverId) {
      return; // Invalid transfer
    }

    // Parse amount from message (х 100, х100, Х 100, etc.)
    const amountMatch = text.match(/[хХ]\s*(\d+)/);
    if (!amountMatch) {
      return; // Invalid format
    }

    const amount = parseInt(amountMatch[1]);
    if (isNaN(amount) || amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма для передачи.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (amount < 10) {
      await bot.sendMessage(chatId, 'Минимальная сумма для передачи: 10 хамяфков.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get sender and receiver users
    const senderUser = await storage.getBotUserByTelegramId(senderId);
    const receiverUser = await storage.getBotUserByTelegramId(receiverId);

    if (!senderUser || !senderUser.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (!receiverUser || !receiverUser.isRegistered) {
      await bot.sendMessage(chatId, 'Получатель не зарегистрирован в боте.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check sender balance
    const senderBalance = parseInt(senderUser.hamsters || '0');
    if (senderBalance < amount) {
      await bot.sendMessage(chatId, `У вас недостаточно хамяфков. Ваш баланс: ${senderBalance} хамяфков.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Perform transfer
    const newSenderBalance = senderBalance - amount;
    const receiverBalance = parseInt(receiverUser.hamsters || '0');
    const newReceiverBalance = receiverBalance + amount;

    // Update balances
    await storage.updateBotUser(senderUser.id, { hamsters: newSenderBalance.toString() });
    await storage.updateBotUser(receiverUser.id, { hamsters: newReceiverBalance.toString() });

    // Send confirmation message
    const senderName = senderUser.nickname;
    const receiverName = receiverUser.nickname;

    await bot.sendMessage(chatId,
      `${senderName} передал ${amount} хамяфков ${receiverName}`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Notify sender and receiver in private messages
    try {
      await bot.sendMessage(senderUser.telegramId,
        `Вы передали ${amount} хамяфков пользователю ${receiverName}.\n` +
        `Ваш новый баланс: ${newSenderBalance} хамяфков.`
      );
    } catch (error) {
      // Ignore if can't send private message to sender
    }

    try {
      await bot.sendMessage(receiverUser.telegramId,
        `Вы получили ${amount} хамяфков от пользователя ${senderName}.\n` +
        `Ваш новый баланс: ${newReceiverBalance} хамяфков.`
      );
    } catch (error) {
      // Ignore if can't send private message to receiver
    }

    // Notify admin about transfer
    await notifyAdminTransfer(senderUser, receiverUser, amount, newSenderBalance, newReceiverBalance);

    log(`Hamsters transfer: ${senderName} -> ${receiverName}, amount: ${amount}`);
  } catch (error: any) {
    log(`Error handling hamsters transfer: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при передаче хамяфков.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Notify admin about hamsters transfer
async function notifyAdminTransfer(sender: BotUser, receiver: BotUser, amount: number, senderBalance: number, receiverBalance: number) {
  try {
    const adminMessage = `Передача хамяфков!

От: ${sender.nickname} (${sender.telegramId})
Кому: ${receiver.nickname} (${receiver.telegramId})
Сумма: ${amount} хамяфков

Баланс отправителя: ${senderBalance} хамяфков
Баланс получателя: ${receiverBalance} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for transfer: ${sender.nickname} -> ${receiver.nickname}`);
  } catch (error) {
    log(`Error sending admin transfer notification: ${error}`);
  }
}

// Casino roulette system
const rouletteBets = new Map<string, { userId: string, color: 'red' | 'black', amount: number, nickname: string }>();

// Handle roulette bet (х к 100 or х ч 100)
async function handleRouletteBet(msg: any) {
  try {
    const userId = msg.from?.id.toString();
    const chatId = msg.chat.id;
    const text = msg.text || '';

    if (!userId) return;

    // Parse bet: х к 100 or х ч 100
    const betMatch = text.toLowerCase().match(/^х\s+([кч])\s+(\d+)$/);
    if (!betMatch) return;

    const colorLetter = betMatch[1];
    const amount = parseInt(betMatch[2]);
    const color = colorLetter === 'к' ? 'red' : 'black';

    if (isNaN(amount) || amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма ставки.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (amount < 10) {
      await bot.sendMessage(chatId, 'Минимальная ставка: 10 хамяфков.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get user from storage
    const user = await storage.getBotUserByTelegramId(userId);
    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check user balance
    const userBalance = parseInt(user.hamsters || '0');
    if (userBalance < amount) {
      await bot.sendMessage(chatId, `У вас недостаточно хамяфков. Ваш баланс: ${userBalance} хамяфков.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Store bet
    const betKey = `${chatId}_${userId}`;
    rouletteBets.set(betKey, {
      userId,
      color,
      amount,
      nickname: user.nickname
    });

    const colorText = color === 'red' ? 'красный' : 'черный';
    await bot.sendMessage(chatId,
      `${user.nickname} поставил ${amount} хамяфков на ${colorText}!\n\n` +
      `Для запуска рулетки напишите: х го`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`Roulette bet: ${user.nickname} bet ${amount} on ${color}`);
  } catch (error: any) {
    log(`Error handling roulette bet: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при размещении ставки.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Handle roulette spin (х го)
async function handleRouletteSpin(msg: any) {
  try {
    const chatId = msg.chat.id;
    const spinUserId = msg.from?.id.toString();

    if (!spinUserId) return;

    // Get all bets for this chat
    const chatBets = [];
    for (const [key, bet] of rouletteBets.entries()) {
      if (key.startsWith(`${chatId}_`)) {
        chatBets.push({ key, ...bet });
      }
    }

    if (chatBets.length === 0) {
      await bot.sendMessage(chatId, 'Нет активных ставок для рулетки!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Generate random color (50/50 chance)
    const winningColor = Math.random() >= 0.5 ? 'red' : 'black';
    const colorText = winningColor === 'red' ? 'красный' : 'черный';
    const colorCircle = winningColor === 'red' ? '🔴' : '⚫';

    await bot.sendMessage(chatId,
      `🎰 РУЛЕТКА КРУТИТСЯ... 🎰\n\n` +
      `${colorCircle} Выпал ${colorText}! ${colorCircle}`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Process all bets
    const winners = [];
    const losers = [];

    for (const bet of chatBets) {
      const user = await storage.getBotUserByTelegramId(bet.userId);
      if (!user) continue;

      const currentBalance = parseInt(user.hamsters || '0');

      if (bet.color === winningColor) {
        // Winner: gets 2x their bet
        const winAmount = bet.amount * 2;
        const newBalance = currentBalance + winAmount;

        await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

        winners.push({
          nickname: bet.nickname,
          bet: bet.amount,
          won: winAmount,
          newBalance
        });
      } else {
        // Loser: loses their bet
        const newBalance = Math.max(0, currentBalance - bet.amount);

        await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

        losers.push({
          nickname: bet.nickname,
          lost: bet.amount,
          newBalance
        });
      }

      // Remove bet
      rouletteBets.delete(bet.key);
    }

    // Send results
    let resultText = `🎰 РЕЗУЛЬТАТЫ РУЛЕТКИ 🎰\n\n`;
    resultText += `${colorCircle} Выпал: ${colorText} ${colorCircle}\n\n`;

    if (winners.length > 0) {
      resultText += `🏆 ПОБЕДИТЕЛИ:\n`;
      for (const winner of winners) {
        resultText += `• ${winner.nickname}: +${winner.won} хамяфков (баланс: ${winner.newBalance})\n`;
      }
      resultText += `\n`;
    }

    if (losers.length > 0) {
      resultText += `💸 ПРОИГРАВШИЕ:\n`;
      for (const loser of losers) {
        resultText += `• ${loser.nickname}: -${loser.lost} хамяфков (баланс: ${loser.newBalance})\n`;
      }
    }

    await bot.sendMessage(chatId, resultText);

    // Notify admin about roulette results
    await notifyAdminRoulette(chatId, winningColor, winners, losers);

    log(`Roulette spin in chat ${chatId}: ${winningColor} won, ${winners.length} winners, ${losers.length} losers`);
  } catch (error: any) {
    log(`Error handling roulette spin: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при запуске рулетки.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Notify admin about roulette results
async function notifyAdminRoulette(chatId: number, winningColor: string, winners: any[], losers: any[]) {
  try {
    const colorText = winningColor === 'red' ? 'красный' : 'черный';

    let adminMessage = `🎰 Рулетка в чате ${chatId}!\n\n`;
    adminMessage += `Выпал: ${colorText}\n`;
    adminMessage += `Победителей: ${winners.length}\n`;
    adminMessage += `Проигравших: ${losers.length}\n\n`;

    if (winners.length > 0) {
      adminMessage += `Победители:\n`;
      for (const winner of winners) {
        adminMessage += `• ${winner.nickname}: +${winner.won} хамяфков\n`;
      }
    }

    if (losers.length > 0) {
      adminMessage += `\nПроигравшие:\n`;
      for (const loser of losers) {
        adminMessage += `• ${loser.nickname}: -${loser.lost} хамяфков\n`;
      }
    }

    adminMessage += `\nДата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for roulette in chat ${chatId}`);
  } catch (error) {
    log(`Error sending admin roulette notification: ${error}`);
  }
}

// Task Management Functions
async function showMyTasks(chatId: number, user: BotUser) {
  try {
    const userTasks = await storage.getUserAdTasks(user.id);

    if (userTasks.length === 0) {
      await bot.sendMessage(chatId, `Мои задания

У вас пока нет активных заданий.`);
      return;
    }

    let tasksText = `Мои задания

Ваши активные задания:

`;

    const buttons = [];

    for (const task of userTasks) {
      const subscribersGot = parseInt(task.subscribersGot || '0');
      const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
      const remainingSubscribers = subscribersNeeded - subscribersGot;
      const isCompleted = remainingSubscribers <= 0;

      tasksText += `📝 ${task.title}\n`;
      tasksText += `🔗 ${task.link}\n`;
      tasksText += `👥 Подписчики: ${subscribersGot}/${subscribersNeeded}\n`;
      tasksText += `💰 Осталось: ${task.remainingAmount} хамяфков\n`;
      tasksText += `📊 Статус: ${isCompleted ? '✅ Завершено' : '🔄 В процессе'}\n\n`;

      // Можно удалить только незавершенные задания
      if (!isCompleted) {
        buttons.push([{
          text: `🗑 Удалить "${task.title}"`,
          callback_data: `delete_task_${task.id}`
        }]);
      }
    }

    buttons.push([{ text: '↩️ Назад', callback_data: 'additional_menu' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, tasksText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing my tasks: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке ваших заданий.');
  }
}

async function deleteUserTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);

    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'Задание не найдено или у вас нет прав для его удаления.');
      return;
    }

    // Проверяем, что задание еще активно (не удалено ранее)
    if (!task.isActive) {
      await bot.sendMessage(chatId, `❌ Задание "${task.title}" уже было удалено ранее.`);
      return;
    }

    const subscribersGot = parseInt(task.subscribersGot || '0');
    const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
    const isCompleted = subscribersGot >= subscribersNeeded;

    if (isCompleted) {
      await bot.sendMessage(chatId, `❌ Нельзя удалить завершенное задание "${task.title}".

Все подписчики уже получили награду.`);
      return;
    }

    // Правильный подсчет возврата средств
    const rewardPerSubscriber = parseInt(task.rewardPerSubscriber || '600');
    const remainingSubscribers = subscribersNeeded - subscribersGot;
    const refundAmount = remainingSubscribers * rewardPerSubscriber;

    const confirmText = `⚠️ Подтвердите удаление задания

📝 Задание: ${task.title}
🔗 Ссылка: ${task.link}
👥 Выполнено: ${subscribersGot}/${subscribersNeeded}
💰 К возврату: ${refundAmount} хамяфков

${subscribersGot > 0 ? `⚠️ Задание частично выполнено! ${subscribersGot} подписчиков уже получили награду.` : ''}

Вы уверены, что хотите удалить это задание?`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: '✅ Да, удалить', callback_data: `confirm_delete_task_${taskId}` },
          { text: '❌ Отмена', callback_data: `cancel_delete_task_${taskId}` }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error deleting user task: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при попытке удалить задание.');
  }
}

async function confirmDeleteTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);

    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'Задание не найдено или у вас нет прав для его удаления.');
      return;
    }

    // Проверяем, что задание еще активно
    if (!task.isActive) {
      await bot.sendMessage(chatId, `❌ Задание "${task.title}" уже было удалено ранее.`);
      return;
    }

    const subscribersGot = parseInt(task.subscribersGot || '0');
    const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
    const isCompleted = subscribersGot >= subscribersNeeded;

    if (isCompleted) {
      await bot.sendMessage(chatId, `❌ Нельзя удалить завершенное задание "${task.title}".`);
      return;
    }

    // Правильно рассчитываем возврат: количество оставшихся подписчиков * цену за подписчика
    const rewardPerSubscriber = parseInt(task.rewardPerSubscriber || '600');
    const remainingSubscribers = subscribersNeeded - subscribersGot;
    const refundAmount = remainingSubscribers * rewardPerSubscriber;
    const userCurrentBalance = parseInt(user.hamsters || '0');
    const newBalance = userCurrentBalance + refundAmount;

    // Обновляем баланс пользователя
    await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

    // Помечаем задание как неактивное
    await storage.updateAdTask(taskId, { isActive: false });

    // Отправляем подтверждение
    await bot.sendMessage(chatId, `✅ Задание "${task.title}" успешно удалено!

💰 Возвращено хамяфков: ${refundAmount}
💳 Ваш новый баланс: ${newBalance} хамяфков

${subscribersGot > 0 ? `📊 Задание было частично выполнено: ${subscribersGot} из ${subscribersNeeded} подписчиков получили награду.` : ''}`);

    // Уведомляем админа
    await notifyAdminTaskDeletion(user, task, refundAmount, subscribersGot, subscribersNeeded);

    // Возвращаемся к списку заданий
    setTimeout(() => showMyTasks(chatId, user), 2000);

    log(`Task deleted by user: ${task.title} by ${user.nickname}, refund: ${refundAmount}`);
  } catch (error) {
    log(`Error confirming task deletion: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении задания.');
  }
}

async function notifyAdminTaskDeletion(user: BotUser, task: AdTask, refundAmount: number, subscribersGot: number, subscribersNeeded: number) {
  try {
    const adminMessage = `🗑 Задание удалено пользователем!

👤 Пользователь: ${user.nickname} (${user.telegramId})
📝 Задание: ${task.title}
🔗 Ссылка: ${task.link}
👥 Выполнено: ${subscribersGot}/${subscribersNeeded}
💰 Возвращено: ${refundAmount} хамяфков
📅 Дата удаления: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for task deletion: ${task.title} by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin task deletion notification: ${error}`);
  }
}

// Function to process web messages and send them via bot
export async function processWebMessages() {
  try {
    const webMessages = await storage.getUnprocessedWebMessages();

    for (const message of webMessages) {
      // Skip messages without text or target
      if (!message.messageText || (!message.targetUserId && !message.targetChatId)) {
        await storage.markWebMessageAsProcessed(message.id, false);
        continue;
      }

      try {
        const targetId = message.targetUserId || message.targetChatId;
        await bot.sendMessage(targetId, message.messageText);

        // Mark as processed
        await storage.markWebMessageAsProcessed(message.id);

        // Save the sent message to regular messages table
        await storage.createMessage({
          telegramChatId: targetId,
          telegramUserId: 'web',
          userName: 'Администратор',
          messageText: message.messageText,
          messageType: 'text',
          isFromBot: true
        });

        log(`Web message sent to ${targetId}: ${message.messageText}`);
      } catch (error) {
        log(`Error sending web message to ${message.targetUserId || message.targetChatId}: ${error}`);

        // Mark as failed
        await storage.markWebMessageAsProcessed(message.id, false);
      }
    }
  } catch (error) {
    log(`Error processing web messages: ${error}`);
  }
}

// Mute and admin management functions
async function handleMuteCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Parse mute command: х мут 1день спам
    const muteMatch = text.match(/^х\s+мут\s+(\d+\s*(?:минут?|час|часа|часов|день|дня|дней|недел[яи]|месяц|месяца|месяцев))\s*(.*)$/i);
    if (!muteMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х мут [время] [причина]\n\nПримеры времени:\n• 30 минут\n• 2 часа\n• 1 день\n• 1 неделя', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const durationText = muteMatch[1].trim();
    const reason = muteMatch[2].trim() || 'Не указана';

    // Check if moderator has rights (moderator rights OR custom role with mute permission)
    const hasModeratorRights = await checkModeratorRights(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'mute');

    if (!hasModeratorRights && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse duration to milliseconds
    const duration = parseDuration(durationText);
    if (!duration) {
      await bot.sendMessage(chatId, 'Неверный формат времени!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const muteUntil = new Date(Date.now() + duration).toISOString();

    // Create mute record
    await storage.createChatMute({
      chatId: chatId,
      userId: targetUserId,
      mutedBy: moderatorId,
      muteReason: reason,
      muteDuration: duration.toString(),
      muteUntil: muteUntil,
      isActive: true
    });

    // Immediately restrict user permissions (but don't delete messages)
    try {
      await bot.restrictChatMember(chatId, parseInt(targetUserId), {
        permissions: {
          can_send_messages: false,
          can_send_media_messages: false,
          can_send_other_messages: false,
          can_add_web_page_previews: false,
          can_send_polls: false,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false
        }
      });
      log(`User ${targetUserId} muted - permissions restricted in chat ${chatId}`);
    } catch (error) {
      log(`Could not restrict user permissions: ${error}`);
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} получил мут на ${durationText}\n` +
      `Модератор: ${moderatorName}\n` +
      `Причина: ${reason}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Schedule unmute
    setTimeout(async () => {
      await handleUnmute(chatId, targetUserId, targetUsername);
    }, duration);

    log(`User ${targetUserId} muted in chat ${chatId} by ${moderatorId} for ${durationText}`);
  } catch (error: any) {
    log(`Error handling mute command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды мута.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAppointAdmin(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначать администраторов!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if target is already admin
    const isAlreadyAdmin = await storage.isChatAdmin(chatId, targetUserId);
    if (isAlreadyAdmin) {
      await bot.sendMessage(chatId, 'Пользователь уже является администратором!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Appoint admin
    await storage.createChatAdmin({
      chatId: chatId,
      userId: targetUserId,
      appointedBy: ownerId
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} назначен администратором бота в этом чате\n` +
      `Теперь может использовать команды модерации (мут)\n` +
      `Назначил: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} appointed as admin in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling admin appointment: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении администратора.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowAdmins(msg: any) {
  try {
    const chatId = msg.chat.id.toString();

    // Получаем настройки чата
    const chatSettings = await storage.getChatSettings(chatId);

    // Получаем создателя чата из Telegram
    let chatCreator: any = null;
    try {
      const chatAdmins = await bot.getChatAdministrators(chatId);
      chatCreator = chatAdmins.find(admin => admin.status === 'creator' && !admin.user.is_bot);
    } catch (error) {
      log(`Error getting chat creator: ${error}`);
    }

    // Получаем админов, назначенных ботом
    const botAdmins = await storage.getAllChatAdmins(chatId);

    // Получаем всех пользователей с ролями
    const allRoleAssignments = await storage.getRoleAssignmentsByChat(chatId);

    let adminText = 'Администраторы чата:\n\n';

    // Показываем создателя или фейкового создателя
    if (chatSettings?.fakeCreatorId) {
      // Показываем фейкового создателя
      try {
        const chatMember = await bot.getChatMember(chatId, parseInt(chatSettings.fakeCreatorId));
        const user = chatMember.user;
        const displayName = user.username ? `@${user.username}` : user.first_name;
        adminText += `Создатель: ${displayName}\n\n`;
      } catch (error) {
        // Если не удается получить информацию из Telegram, берем из наших пользователей
        const botUser = await storage.getBotUserByTelegramId(chatSettings.fakeCreatorId);
        const displayName = botUser?.nickname || 'Неизвестный пользователь';
        adminText += `Создатель: ${displayName}\n\n`;
      }
    } else if (chatCreator && !chatSettings?.creatorHidden) {
      // Показываем настоящего создателя, если он не скрыт
      const user = chatCreator.user;
      const displayName = user.username ? `@${user.username}` : user.first_name;
      adminText += `Создатель: ${displayName}\n\n`;
    }

    // Показываем админов
    if (botAdmins.length > 0) {
      adminText += 'Админы:\n';
      for (const admin of botAdmins) {
        try {
          const chatMember = await bot.getChatMember(chatId, parseInt(admin.userId));
          const user = chatMember.user;
          const displayName = user.username ? `@${user.username}` : user.first_name;
          adminText += `${displayName}\n`;
        } catch (error) {
          // Если не удается получить информацию из Telegram, берем из наших пользователей
          const botUser = await storage.getBotUserByTelegramId(admin.userId);
          const displayName = botUser?.nickname || 'Неизвестный пользователь';
          adminText += `${displayName}\n`;
        }
      }
    }

    // Показываем пользователей с ролями
    if (allRoleAssignments.length > 0) {
      const roleUsers = new Map();

      for (const assignment of allRoleAssignments) {
        const role = await storage.getCustomRole(assignment.roleId);
        if (role) {
          if (!roleUsers.has(assignment.userId)) {
            roleUsers.set(assignment.userId, []);
          }
          roleUsers.get(assignment.userId).push(role.displayName);
        }
      }

      if (roleUsers.size > 0) {
        if (botAdmins.length > 0) {
          adminText += '\n';
        }
        adminText += 'Роли:\n';

        for (const [userId, roles] of roleUsers.entries()) {
          try {
            const chatMember = await bot.getChatMember(chatId, parseInt(userId));
            const user = chatMember.user;
            const displayName = user.username ? `@${user.username}` : user.first_name;
            adminText += `${displayName} - ${roles.join(', ')}\n`;
          } catch (error) {
            // Если не удается получить информацию из Telegram, берем из наших пользователей
            const botUser = await storage.getBotUserByTelegramId(userId);
            const displayName = botUser?.nickname || 'Неизвестный пользователь';
            adminText += `${displayName} - ${roles.join(', ')}\n`;
          }
        }
      }
    }

    if (botAdmins.length === 0 && allRoleAssignments.length === 0) {
      adminText += 'Других админов нет.';
    }

    await bot.sendMessage(chatId, adminText, {
      reply_to_message_id: msg.message_id
    });

    log(`Admin list shown in chat ${chatId}`);
  } catch (error: any) {
    log(`Error showing admins: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при получении списка администраторов.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowMyInfo(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) {
      return;
    }

    // Получаем пользователя из бота
    const user = await storage.getBotUserByTelegramId(userId);

    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вам нужно зарегистрироваться в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Определяем роль пользователя в чате
    let userRole = 'участник';

    try {
      // Сначала проверяем админов бота
      const isAdmin = await storage.isChatAdmin(chatId, userId);
      if (isAdmin) {
        userRole = 'админ';
      } else {
        // Проверяем пользовательские роли
        const userRoles = await storage.getUserRoles(chatId, userId);
        if (userRoles.length > 0) {
          userRole = userRoles.map(role => role.displayName).join(', ');
        } else {
          // Только если нет роли в боте, проверяем статус в Telegram
          const chatMember = await bot.getChatMember(chatId, parseInt(userId));

          if (chatMember.status === 'creator') {
            userRole = 'создатель';
          } else if (chatMember.status === 'administrator') {
            userRole = 'администратор Telegram';
          }
          // Если обычный участник, роль остается 'участник'
        }
      }
    } catch (error) {
      log(`Error getting user chat status: ${error}`);
      // Если ошибка, проверяем только наши данные
      const isAdmin = await storage.isChatAdmin(chatId, userId);
      if (isAdmin) {
        userRole = 'админ';
      } else {
        const userRoles = await storage.getUserRoles(chatId, userId);
        if (userRoles.length > 0) {
          userRole = userRoles.map(role => role.displayName).join(', ');
        }
      }
    }

    const infoText = `Вы ${user.nickname}, а в этом чате ${userRole}`;

    await bot.sendMessage(chatId, infoText, {
      reply_to_message_id: msg.message_id
    });

    log(`User info shown for ${user.nickname} in chat ${chatId}`);
  } catch (error: any) {
    log(`Error showing user info: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при получении информации о пользователе.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRemoveAdmin(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может снимать администраторов!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if target is admin
    const isAdmin = await storage.isChatAdmin(chatId, targetUserId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'Пользователь не является администратором!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Remove admin
    await storage.removeChatAdmin(chatId, targetUserId);

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} снят с должности администратора бота\n` +
      `Больше не может использовать команды модерации\n` +
      `Снял: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} removed as admin in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling admin removal: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при снятии администратора.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function checkCustomRolePermission(chatId: string, userId: string, permission: string): Promise<boolean> {
  try {
    // Get user's role assignments for this chat
    const assignments = await storage.getRoleAssignmentsByUser(userId, chatId);

    for (const assignment of assignments) {
      const role = await storage.getCustomRole(assignment.roleId);
      if (role && role.chatId === chatId) {
        const permissions = JSON.parse(role.permissions || '[]');
        if (permissions.includes(permission)) {
          log(`User ${userId} has permission ${permission} via role ${role.name} in chat ${chatId}`);
          return true;
        }
      }
    }

    log(`User ${userId} does not have permission ${permission} in chat ${chatId}`);
    return false;
  } catch (error) {
    log(`Error checking custom role permission: ${error}`);
    return false;
  }
}

async function checkModeratorRights(chatId: string, userId: string): Promise<boolean> {
  try {
    // Сначала проверяем, является ли пользователь владельцем чата в Telegram
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    if (chatMember.status === 'creator') {
      return true;
    }

    // Проверяем, назначен ли пользователь админом через нашего бота
    const isAppointedAdmin = await storage.isChatAdmin(chatId, userId);
    return isAppointedAdmin;
  } catch (error) {
    log(`Error checking moderator rights: ${error}`);
    return false;
  }
}

async function checkChatOwner(chatId: string, userId: string): Promise<boolean> {
  try {
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    return chatMember.status === 'creator';
  } catch (error) {
    log(`Error checking chat owner: ${error}`);
    return false;
  }
}

function parseDuration(durationText: string): number | null {
  const match = durationText.match(/(\d+)\s*(минут?|час|часа|часов|день|дня|дней|недел[яи]|месяц|месяца|месяцев)/i);
  if (!match) return null;

  const amount = parseInt(match[1]);
  const unit = match[2].toLowerCase();

  if (unit.includes('минут')) {
    return amount * 60 * 1000;
  } else if (unit.includes('час')) {
    return amount * 60 * 60 * 1000;
  } else if (unit.includes('день') || unit.includes('дня') || unit.includes('дней')) {
    return amount * 24 * 60 * 60 * 1000;
  } else if (unit.includes('недел')) {
    return amount * 7 * 24 * 60 * 60 * 1000;
  } else if (unit.includes('месяц')) {
    return amount * 30 * 24 * 60 * 60 * 1000;
  }

  return null;
}

async function handleUnmute(chatId: string, userId: string, username: string) {
  try {
    const activeMute = await storage.getActiveMute(chatId, userId);
    if (activeMute) {
      await storage.deactivateMute(activeMute.id);

      // Restore full user permissions - try multiple approaches
      let restored = false;

      // Method 1: Try to promote user (gives full member rights)
      try {
        await bot.promoteChatMember(chatId, parseInt(userId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false,
          can_manage_topics: false
        });
        log(`User ${userId} auto-unmuted via promote - permissions fully restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Auto-unmute promote method failed: ${error}`);
      }

      // Method 2: If promote failed, try ban and immediately unban to reset status
      if (!restored) {
        try {
          await bot.banChatMember(chatId, parseInt(userId));
          await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
          await bot.unbanChatMember(chatId, parseInt(userId));
          log(`User ${userId} auto-unmuted via ban/unban reset - permissions restored in chat ${chatId}`);
          restored = true;
        } catch (error) {
          log(`Auto-unmute ban/unban method failed: ${error}`);
        }
      }

      // Method 3: Final fallback - restrict with all permissions enabled
      if (!restored) {
        try {
          await bot.restrictChatMember(chatId, parseInt(userId), {
            permissions: {
              can_send_messages: true,
              can_send_media_messages: true,
              can_send_other_messages: true,
              can_add_web_page_previews: true,
              can_send_polls: true,
              can_invite_users: true,
              can_pin_messages: false,
              can_change_info: false
            }
          });
          log(`User ${userId} auto-unmuted via restrict - permissions restored in chat ${chatId}`);
          restored = true;
        } catch (error) {
          log(`Auto-unmute restrict method failed: ${error}`);
        }
      }

      if (!restored) {
        log(`Could not auto-restore user permissions for ${userId} - all methods failed`);
      }

      await bot.sendMessage(chatId, `${username} может снова общаться в чате`);
      log(`User ${userId} unmuted in chat ${chatId}`);
    }
  } catch (error) {
    log(`Error handling unmute: ${error}`);
  }
}

// Check expired mutes periodically
async function checkExpiredMutes() {
  try {
    const expiredMutes = await storage.getExpiredMutes();

    for (const mute of expiredMutes) {
      await storage.deactivateMute(mute.id);

      try {
        // Restore full user permissions
        await bot.restrictChatMember(mute.chatId, parseInt(mute.userId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: true,
          can_pin_messages: false,
          can_change_info: false
        });

        // Get user info for unmute message
        const user = await storage.getBotUserByTelegramId(mute.userId);
        const username = user?.nickname || 'Пользователь';

        await bot.sendMessage(mute.chatId, `${username} может снова общаться в чате`);
        log(`User ${mute.userId} automatically unmuted in chat ${mute.chatId}`);
      } catch (error) {
        log(`Error sending unmute message or restoring permissions: ${error}`);
      }
    }
  } catch (error) {
    log(`Error checking expired mutes: ${error}`);
  }
}

// Start checking expired mutes every minute
setInterval(checkExpiredMutes, 60 * 1000); // Check every minute

// Start periodic web message processing
setInterval(processWebMessages, 3000); // Check every 3 seconds

// Admin menu functions
async function showAdminMenu(chatId: number) {
  const appealedProofs = await storage.getAppealedReactionProofs();

  const adminText = `🔧 Админ панель

Доступные действия:

• Апелляции: ${appealedProofs.length} ожидают рассмотрения
• Статистика пользователей
• Управление заданиями`;

  const keyboard = {
    inline_keyboard: [
      [{ text: `📋 Апелляции (${appealedProofs.length})`, callback_data: 'view_appeals' }],
      [{ text: '📊 Статистика', callback_data: 'view_stats' }],
      [{ text: '🔙 Закрыть', callback_data: 'admin_menu' }] // Corrected callback_data to 'admin_menu' to go back
    ]
  };

  await bot.sendMessage(chatId, adminText, { reply_markup: keyboard });
}

async function showAppeals(chatId: number) {
  try {
    const appealedProofs = await storage.getAppealedReactionProofs();

    if (appealedProofs.length === 0) {
      await bot.sendMessage(chatId, '📋 Апелляции\n\nНет активных апелляций для рассмотрения.');
      return;
    }

    let appealsText = `📋 Апелляции (${appealedProofs.length})\n\n`;

    const buttons = [];

    for (const proof of appealedProofs.slice(0, 10)) {
      const user = await storage.getBotUser(proof.userId);
      const task = await storage.getReactionTask(proof.taskId);

      appealsText += `👤 ${user?.nickname || 'Неизвестен'}\n`;
      appealsText += `💰 Задание: ${task?.pricePerReaction || 600} хамяфков\n`;
      appealsText += `📅 ${new Date(proof.appealedAt || '').toLocaleDateString('ru-RU')}\n\n`;

      // Send photo
      if (proof.proofImageUrl) {
        await bot.sendPhoto(chatId, proof.proofImageUrl, {
          caption: `Апелляция от ${user?.nickname}\nЗадание: ${task?.pricePerReaction || 600} хамяфков`
        });
      }

      buttons.push([
        { text: `✅ Одобрить (${user?.nickname})`, callback_data: `admin_approve_appeal_${proof.id}` },
        { text: `❌ Отклонить (${user?.nickname})`, callback_data: `admin_reject_appeal_${proof.id}` }
      ]);
    }

    buttons.push([{ text: '🔙 Назад', callback_data: 'admin_menu' }]);

    const keyboard = { inline_keyboard: buttons };
    await bot.sendMessage(chatId, appealsText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing appeals: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при загрузке апелляций.');
  }
}

// Reaction proof review functions
async function approveReactionProof(chatId: number, taskOwner: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== taskOwner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'approved' });

    // Award user
    const awardedHamsters = parseInt(task.pricePerReaction || '600');
    await storage.addHamsters(proof.userId, awardedHamsters);

    // Update task progress
    const newReactionsGot = parseInt(task.reactionsGot || '0') + 1;
    await storage.updateReactionTask(proof.taskId, { reactionsGot: newReactionsGot.toString() });

    // Check if task is completed
    if (newReactionsGot >= parseInt(task.reactionsNeeded || '0')) {
      await storage.updateReactionTask(proof.taskId, { status: 'completed' });
    }

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `✅ Ваше доказательство одобрено!\n\n` +
        `Получено: ${awardedHamsters} хамяфков\n` +
        `Спасибо за выполнение задания!`
      );
    }

    await bot.sendMessage(chatId, '✅ Доказательство одобрено! Пользователь получил ' + awardedHamsters + ' хамяфков.');

    log(`Reaction proof approved: ${proofId} by task owner ${taskOwner.nickname}`);
  } catch (error) {
    log(`Error approving reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при одобрении доказательства.');
  }
}

async function rejectReactionProof(chatId: number, taskOwner: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== taskOwner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'rejected' });

    // Notify user with appeal option
    const appealText = `❌ Ваше доказательство отклонено владельцем задания.

🔄 Вы можете подать апелляцию, если считаете, что задание выполнено правильно.

При подаче апелляции ваше доказательство будет рассмотрено администратором.`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '📝 Подать апелляцию', callback_data: `appeal_proof_${proofId}` }],
        [{ text: '❌ Закрыть', callback_data: 'close_appeal' }]
      ]
    };

    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId, appealText, { reply_markup: keyboard });
    }

    await bot.sendMessage(chatId, '❌ Доказательство отклонено. Пользователь уведомлен.');

    log(`Reaction proof rejected: ${proofId} by task owner ${taskOwner.nickname}`);
  } catch (error) {
    log(`Error rejecting reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при отклонении доказательства.');
  }
}

async function submitAppeal(chatId: number, user: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof || proof.userId !== user.id) {
      await bot.sendMessage(chatId, 'Доказательство не найдено или у вас нет прав на апелляцию.');
      return;
    }

    if (proof.status !== 'rejected') {
      await bot.sendMessage(chatId, 'Апелляция возможна только для отклоненных доказательств.');
      return;
    }

    // Update proof status to appealed
    await storage.updateReactionProof(proofId, {
      status: 'appealed',
      appealedAt: new Date().toISOString()
    });

    await bot.sendMessage(chatId,
      `📝 Апелляция подана!

Ваше доказательство отправлено на рассмотрение администратору.

⏳ Ожидайте результата рассмотрения.`
    );

    // Notify admin
    await notifyAdminAboutAppeal(user, proofId);

    log(`Appeal submitted: ${proofId} by user ${user.nickname}`);
  } catch (error) {
    log(`Error submitting appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при подаче апелляции.');
  }
}

async function adminApproveAppeal(chatId: number, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'appeal_approved' });

    // Award compensation of 1000 hamsters
    await storage.addHamsters(proof.userId, 1000);

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `✅ Ваша апелляция одобрена администратором!\n\n` +
        `Получена компенсация: 1000 хамяфков\n\n` +
        `Спасибо за терпение!`
      );
    }

    await bot.sendMessage(chatId, '✅ Апелляция одобрена! Пользователь получил компенсацию 1000 хамяфков.');

    log(`Appeal approved by admin: ${proofId}, compensation: 1000 hamsters`);
  } catch (error) {
    log(`Error approving appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при одобрении апелляции.');
  }
}

async function adminRejectAppeal(chatId: number, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'appeal_rejected' });

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `❌ Ваша апелляция отклонена администратором.

К сожалению, задание признано невыполненным.`
      );
    }

    await bot.sendMessage(chatId, '❌ Апелляция отклонена. Пользователь уведомлен.');

    log(`Appeal rejected by admin: ${proofId}`);
  } catch (error) {
    log(`Error rejecting appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при отклонении апелляции.');
  }
}

// Notification functions
async function notifyTaskOwnerForReactionReview(user: BotUser, taskId: string, photoFileId: string, proofId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task) return;

    const taskOwner = await storage.getBotUser(task.creatorId);
    if (!taskOwner) return;

    const reviewText = `📋 Новое доказательство реакции!

👤 От пользователя: ${user.nickname}
💰 Награда: ${task.pricePerReaction} хамяфков

Проверьте доказательство и примите решение:`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '✅ Одобрить', callback_data: `approve_proof_${proofId}` }],
        [{ text: '❌ Отклонить', callback_data: `reject_proof_${proofId}` }]
      ]
    };

    await bot.sendPhoto(taskOwner.telegramId, photoFileId, {
      caption: reviewText,
      reply_markup: keyboard
    });

    log(`Task owner notified for reaction review: ${taskOwner.nickname} for proof ${proofId}`);
  } catch (error) {
    log(`Error notifying task owner: ${error}`);
  }
}

async function notifyAdminAboutAppeal(user: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    const task = await storage.getReactionTask(proof.taskId);

    const adminMessage = `📝 Новая апелляция!

👤 Пользователь: ${user.nickname} (${user.telegramId})
💰 Задание: ${task?.pricePerReaction || 600} хамяфков
📅 Дата: ${new Date().toLocaleString('ru-RU')}

Доказательство пользователя было отклонено владельцем задания.
Требуется рассмотрение администратором.

Используйте /admin_menu для просмотра всех апелляций.`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notified about appeal: ${proofId} from user ${user.nickname}`);
  } catch (error) {
    log(`Error notifying admin about appeal: ${error}`);
  }
}

// Auto-compensation system
async function scheduleAutoCompensation(proofId: string, userId: string, amount: number) {
  // Store auto-compensation data
  const autoCompensation = {
    proofId,
    userId,
    amount: amount.toString(),
    scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // 24 hours from now
    processed: false,
    createdAt: new Date().toISOString()
  };

  await storage.createAutoCompensation(autoCompensation);
  log(`Auto-compensation scheduled for proof ${proofId} in 24 hours: ${amount} hamsters`);
}

// Check for auto-compensations (run every hour)
async function checkAutoCompensations() {
  try {
    const pendingCompensations = await storage.getPendingAutoCompensations();

    for (const compensation of pendingCompensations) {
      const scheduledDate = new Date(compensation.scheduledFor);
      const now = new Date();

      if (now >= scheduledDate) {
        // Check if proof is still pending (not reviewed)
        const proof = await storage.getReactionProof(compensation.proofId);

        if (proof && proof.status === 'pending') {
          // Apply auto-compensation
          await storage.addHamsters(compensation.userId, parseInt(compensation.amount));

          // Mark as processed
          await storage.updateAutoCompensation(compensation.id, { processed: true });

          // Update proof status
          await storage.updateReactionProof(compensation.proofId, { status: 'auto_compensated' });

          // Notify user
          const user = await storage.getBotUser(compensation.userId);
          if (user) {
            await bot.sendMessage(user.telegramId,
              `⏰ Автоматическая компенсация!

Владелец задания не рассмотрел ваше доказательство в течение 24 часов.

Получена компенсация: ${compensation.amount} хамяфков

Спасибо за терпение!`
            );
          }

          log(`Auto-compensation applied: ${compensation.amount} hamsters to user ${compensation.userId}`);
        } else {
          // Proof was reviewed, mark compensation as processed
          await storage.updateAutoCompensation(compensation.id, { processed: true });
        }
      }
    }
  } catch (error) {
    log(`Error checking auto-compensations: ${error}`);
  }
}



// Start auto-compensation checking (run every hour)
setInterval(checkAutoCompensations, 60 * 60 * 1000); // Check every hour



// Start penalty checking (run every 3 seconds)
setInterval(checkPendingPenalties, 3 * 1000); // Check every 3 seconds

// Creator management functions
async function handleHideCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) return;

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может скрыть создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to hide creator
    await storage.updateChatSettings(chatId, { creatorHidden: true, fakeCreatorId: null });

    await bot.sendMessage(chatId, 'Создатель скрыт и не будет отображаться в списке администраторов.', {
      reply_to_message_id: msg.message_id
    });

    log(`Creator hidden in chat ${chatId} by ${userId}`);
  } catch (error: any) {
    log(`Error hiding creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при скрытии создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) return;

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может показать создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to show creator
    await storage.updateChatSettings(chatId, { creatorHidden: false, fakeCreatorId: null });

    await bot.sendMessage(chatId, 'Создатель теперь отображается в списке администраторов.', {
      reply_to_message_id: msg.message_id
    });

    log(`Creator shown in chat ${chatId} by ${userId}`);
  } catch (error: any) {
    log(`Error showing creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при отображении создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleFakeCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначить фейкового создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to set fake creator
    await storage.updateChatSettings(chatId, { 
      creatorHidden: false, 
      fakeCreatorId: targetUserId 
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} назначен фейковым создателем чата\n` +
      `Теперь будет отображаться как создатель в команде "х кто админ"\n` +
      `Назначил: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`Fake creator set: ${targetUserId} in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error setting fake creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении фейкового создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleBanCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has ban permission through custom role
    const isOwner = await checkChatOwner(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'ban');

    if (!isOwner && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Ban user from chat
    try {
      await bot.banChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} banned from chat ${chatId} by ${moderatorId}`);
    } catch (error) {
      log(`Could not ban user ${targetUserId}: ${error}`);
      await bot.sendMessage(chatId, 'Ошибка при бане пользователя. Проверьте права бота.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} заблокирован в чате\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} banned in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling ban command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды бана.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleUnbanCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has ban permission through custom role
    const isOwner = await checkChatOwner(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'ban');

    if (!isOwner && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Unban user from chat
    try {
      await bot.unbanChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} unbanned from chat ${chatId} by ${moderatorId}`);
    } catch (error) {
      log(`Could not unban user ${targetUserId}: ${error}`);
      await bot.sendMessage(chatId, 'Ошибка при разбане пользователя. Возможно, пользователь не был забанен.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} разблокирован в чате\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} unbanned in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling unban command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды разбана.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleCreateCustomRole(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can create custom roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может создавать пользовательские роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х создать модер
    const roleMatch = text.match(/^х\s+создать\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х создать [название роли]\n\nПример: х создать модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role with this name already exists
    const existingRole = await storage.getCustomRoleByName(chatId, roleName);
    if (existingRole) {
      await bot.sendMessage(chatId, `Роль "${roleName}" уже существует в этом чате!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Create the custom role with empty permissions initially
    const role = await storage.createCustomRole({
      chatId: chatId,
      name: roleName,
      displayName: roleName,
      permissions: JSON.stringify([]), // Start with no permissions
      createdBy: ownerId
    });

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Настроить роль 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `✅ Роль "${roleName}" создана!\n\n` +
      `Нажмите кнопку ниже для настройки прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Custom role "${roleName}" created in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error creating custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при создании роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAssignCustomRole(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const assignerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';

    if (!assignerId || !targetUserId || assignerId === targetUserId) {
      return;
    }

    // Check if user is chat owner (only owner can assign custom roles)
    const isOwner = await checkChatOwner(chatId, assignerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначать пользовательские роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х назначить модер
    const roleMatch = text.match(/^х\s+назначить\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х назначить [название роли]\n\nПример: х назначить модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if user already has this role
    const hasRole = await storage.hasRole(chatId, targetUserId, roleName);
    if (hasRole) {
      await bot.sendMessage(chatId, `Пользователь уже имеет роль "${roleName}"!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Assign role to user
    await storage.assignRole({
      chatId: chatId,
      userId: targetUserId,
      roleId: role.id,
      assignedBy: assignerId
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const assignerUser = await storage.getBotUserByTelegramId(assignerId);
    const assignerName = assignerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `✅ ${targetUsername} назначен на роль "${role.displayName}"\n` +
      `Теперь может использовать команды этой роли\n` +
      `Назначил: ${assignerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} assigned role "${roleName}" in chat ${chatId} by ${assignerId}`);
  } catch (error: any) {
    log(`Error assigning custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleConfigurationCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can configure roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х настроить роль модер
    const roleMatch = text.match(/^х\s+настроить\s+роль\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х настроить роль [название роли]\n\nПример: х настроить роль модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Настроить роль 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `🎯 Настройка роли "${role.displayName}"\n\n` +
      `Нажмите кнопку ниже для настройки прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Role configuration command used for role "${roleName}" in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling role configuration command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при настройке роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleSettingsCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can configure roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х настроить модер
    const roleMatch = text.match(/^х\s+настроить\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х настроить [название роли]\n\nПример: х настроить модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Изменить настройки роли 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `🎯 Изменение настроек роли "${role.displayName}"\n\n` +
      `Нажмите кнопку ниже для изменения прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Role settings command used for role "${roleName}" in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling role settings command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при изменении настроек роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleDelete(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can delete roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может удалять роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х удалить роль модер
    const roleMatch = text.match(/^х\s+удалить\s+роль\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х удалить роль [название роли]\n\nПример: х удалить роль модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get role assignments count
    const assignments = await storage.getRoleAssignments(role.id);
    const assignmentsCount = assignments.length;

    // Delete the role
    const deleted = await storage.deleteCustomRole(role.id);

    if (deleted) {
      await bot.sendMessage(chatId, 
        `✅ Роль "${role.displayName}" успешно удалена!` +
        (assignmentsCount > 0 ? `\n\n📊 Было удалено ${assignmentsCount} назначений этой роли.` : ''), 
        {
          reply_to_message_id: msg.message_id
        }
      );

      log(`Custom role "${roleName}" deleted in chat ${chatId} by ${ownerId}, ${assignmentsCount} assignments removed`);
    } else {
      await bot.sendMessage(chatId, `❌ Ошибка при удалении роли "${roleName}".`, {
        reply_to_message_id: msg.message_id
      });
    }
  } catch (error: any) {
    log(`Error deleting custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при удалении роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function toggleRolePermission(callbackQuery: any, chatId: number, userId: string, roleId: string, permission: string) {
  try {
    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Роль не найдена'});
      return;
    }

    // Check if user is the owner
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Только владелец чата может настраивать роли'});
      return;
    }

    // Toggle permission
    const permissions = JSON.parse(role.permissions || '[]');
    const permissionIndex = permissions.indexOf(permission);

    if (permissionIndex === -1) {
      permissions.push(permission);
    } else {
      permissions.splice(permissionIndex, 1);
    }

    // Update role in storage
    await storage.updateCustomRole(roleId, {
      permissions: JSON.stringify(permissions)
    });

    // Update the inline keyboard
    const keyboard = {
      inline_keyboard: [
        [
          {
            text: permissions.includes('mute') ? '✅ Мут' : '❌ Мут',
            callback_data: `toggle_perm_${roleId}_mute`
          }
        ],
        [
          {
            text: permissions.includes('ban') ? '✅ Бан' : '❌ Бан',
            callback_data: `toggle_perm_${roleId}_ban`
          }
        ],
        [
          {
            text: permissions.includes('manage_ads') ? '✅ Управление рекламой' : '❌ Управление рекламой',
            callback_data: `toggle_perm_${roleId}_manage_ads`
          }
        ],
        [
          {
            text: '✅ Сохранить настройки',
            callback_data: `save_role_${roleId}`
          }
        ]
      ]
    };

    // Update the message
    await bot.editMessageReplyMarkup(keyboard, {
      chat_id: chatId,
      message_id: callbackQuery.message.message_id
    });

    await bot.answerCallbackQuery(callbackQuery.id, {text: `Разрешение "${permission}" ${permissionIndex === -1 ? 'включено' : 'отключено'}`});

    log(`Permission ${permission} toggled for role ${roleId} by user ${userId}`);
  } catch (error: any) {
    log(`Error toggling role permission: ${error}`);
    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Произошла ошибка'});
  }
}

async function saveRoleConfiguration(callbackQuery: any, chatId: number, userId: string, roleId: string) {
  try {
    //    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Роль не найдена'});
      return;
    }

    // Check if user is the owner
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Только владелец чата может настраивать роли'});
      return;
    }

    const permissions = JSON.parse(role.permissions || '[]');
    const permissionText = permissions.length > 0 
      ? permissions.map(p => {
          switch(p) {
            case 'mute': return 'Мут';
            case 'ban': return 'Бан';
            case 'manage_ads': return 'Управление рекламой';
            default: return p;
          }
        }).join(', ')
      : 'Нет разрешений';

    await bot.sendMessage(chatId, 
      `✅ Настройки роли "${role.displayName}" сохранены!\n\n` +
      `Разрешения: ${permissionText}\n\n` +
      `Теперь вы можете назначать эту роль пользователям командой:\n` +
      `х назначить ${role.name} @пользователь`
    );

    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Настройки сохранены!'});

    log(`Role configuration saved for role ${roleId} by user ${userId}`);
  } catch (error: any) {
    log(`Error saving role configuration: ${error}`);
    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Произошла ошибка при сохранении'});
  }
}

async function handleUnmuteCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has mute permission through custom role
    const hasModeratorRights = await checkModeratorRights(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'mute');

    if (!hasModeratorRights && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Deactivate mute if exists
    const activeMute = await storage.getActiveMute(chatId, targetUserId);
    if (activeMute) {
      await storage.deactivateMute(activeMute.id);
    }

    // Always try to restore full user permissions regardless of mute status
    let restored = false;

    // Method 1: Try ban and immediately unban to reset all restrictions
    try {
      await bot.banChatMember(chatId, parseInt(targetUserId));
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
      await bot.unbanChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} unmuted via ban/unban reset - all restrictions removed in chat ${chatId}`);
      restored = true;
    } catch (error) {
      log(`Ban/unban method failed: ${error}`);
    }

    // Method 2: If ban/unban failed, try restrict with all permissions enabled
    if (!restored) {
      try {
        await bot.restrictChatMember(chatId, parseInt(targetUserId), {
          permissions: {
            can_send_messages: true,
            can_send_media_messages: true,
            can_send_other_messages: true,
            can_add_web_page_previews: true,
            can_send_polls: true,
            can_invite_users: true,
            can_pin_messages: false,
            can_change_info: false
          }
        });
        log(`User ${targetUserId} unmuted via restrict - permissions restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Restrict method failed: ${error}`);
      }
    }

    // Method 3: Try to promote user (gives full member rights)
    if (!restored) {
      try {
        await bot.promoteChatMember(chatId, parseInt(targetUserId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false,
          can_manage_topics: false
        });
        log(`User ${targetUserId} unmuted via promote - permissions fully restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Promote method failed: ${error}`);
      }
    }

    if (!restored) {
      log(`Could not restore user permissions for ${targetUserId} - all methods failed`);
      await bot.sendMessage(chatId, `Не удалось снять все ограничения с пользователя. Возможно, у бота недостаточно прав.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} размучен - все ограничения сняты\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} manually unmuted in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling unmute command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды снятия мута.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Anti-spam moderation functions
async function handleAntiSpamToggle(msg: any, enabled: boolean) {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id.toString();

  try {
    // Check if user is bot admin (can manage any chat)
    const isBotAdmin = userId === '7799297944'; // Admin telegram ID

    log(`Anti-spam toggle: User ${userId}, isBotAdmin: ${isBotAdmin}`);

    if (!isBotAdmin) {
      // If not bot admin, check if user is chat owner OR has manage_ads permission
      const hasRolePermission = await checkCustomRolePermission(chatId, userId, 'manage_ads');
      const isOwner = await checkChatOwner(chatId, userId);

      if (!hasRolePermission && !isOwner) {
        await bot.sendMessage(chatId, 'У вас нет прав для управления настройками рекламы.', {
          reply_to_message_id: msg.message_id
        });
        return;
      }
    }

    // Get or create chat record
    let chat = await storage.getChat(chatId);
    if (!chat) {
      chat = await storage.createChat({
        telegramChatId: chatId,
        chatTitle: msg.chat.title || null,
        chatType: msg.chat.type,
        antiSpamEnabled: enabled
      });
    } else {
      await storage.updateChat(chatId, { antiSpamEnabled: enabled });
    }

    const statusText = enabled ? 'включена - ссылки удаляются' : 'отключена - ссылки разрешены всем';
    const userRole = userId === '7799297944' ? '(админ бота)' : '(владелец чата)';
    await bot.sendMessage(chatId, `✅ Модерация рекламы ${statusText} ${userRole}.`, {
      reply_to_message_id: msg.message_id
    });

    log(`Anti-spam toggled in chat ${chatId}: ${enabled} by user ${userId}`);
  } catch (error) {
    log(`Error toggling anti-spam: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при изменении настроек модерации.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAntiSpamModeration(msg: any) {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id.toString();
  const text = msg.text || '';

  try {
    // Get chat settings
    const chat = await storage.getChat(chatId);

    // If no chat record or anti-spam is disabled, skip moderation
    if (!chat || !chat.antiSpamEnabled) {
      return;
    }

    // Check if user is admin or owner (they are exempt from moderation)
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    if (chatMember.status === 'creator' || chatMember.status === 'administrator') {
      return;
    }

    // Check for visible links and spam patterns in text
    const linkPatterns = [
      /https?:\/\/[^\s]+/gi,
      /t\.me\/[^\s]+/gi,
      /@[a-zA-Z0-9_]+/gi,
      /телеграм\s*канал/gi,
      /подписывайтесь/gi,
      /переходите\s*по\s*ссылке/gi,
      /реклама/gi,
      /продаю/gi,
      /покупаю/gi,
      /заработок/gi
    ];

    let containsSpam = linkPatterns.some(pattern => pattern.test(text.toLowerCase()));

    // Check for hidden inline links in message entities
    if (msg.entities && msg.entities.length > 0) {
      for (const entity of msg.entities) {
        // Check for text_link entities (hidden inline links)
        if (entity.type === 'text_link' && entity.url) {
          containsSpam = true;
          log(`Hidden inline link detected: ${entity.url}`);
          break;
        }

        // Check for URL entities
        if (entity.type === 'url') {
          containsSpam = true;
          break;
        }

        // Check for mention entities
        if (entity.type === 'mention') {
          containsSpam = true;
          break;
        }
      }
    }

    if (containsSpam) {
      // Delete the message
      await bot.deleteMessage(chatId, msg.message_id);

      // Send warning message (will auto-delete after 10 seconds)
      try {
        const username = msg.from.username ? `@${msg.from.username}` : msg.from.first_name;
        const warningMsg = await bot.sendMessage(chatId, 
          `${username} в этом чате нельзя скидывать ссылки`
        );

        // Delete warning message after 10 seconds
        setTimeout(async () => {
          try {
            await bot.deleteMessage(chatId, warningMsg.message_id);
          } catch (error) {
            // Ignore if message is already deleted
          }
        }, 10000);
      } catch (error) {
        // Don't try to reply to deleted message
        log(`Warning message not sent (original message already deleted): ${error}`);
      }

      log(`Spam message deleted in chat ${chatId} from user ${userId}: ${text.substring(0, 50)}... (entities: ${msg.entities?.length || 0})`);
    }
  } catch (error) {
    log(`Error in anti-spam moderation: ${error}`);
  }
}

// Commands list function
async function showCommands(chatId: number, user: BotUser) {
  const commandsText = `📋 Команды бота

🏠 Основные команды:
• /start - Запуск бота
• /menu - Главное меню

💰 Команды в чатах:
• х - Проверить баланс
• х [сумма] (в ответ на сообщение) - Перевести хамяфки
• х к [сумма] - Поставить на красное в рулетке
• х ч [сумма] - Поставить на черное в рулетке  
• х го - Запустить рулетку

🛡️ Модерация (владельцы чатов и админы):
• х отключить рекламу - Удалять все ссылки (кроме админов)
• х включить рекламу - Разрешить всем отправлять ссылки
• х мут [время] [причина] (в ответ) - Заглушить пользователя
• х снять мут (в ответ) - Снять мут с пользователя
•х размут (в ответ) - Снять мут с пользователя
• х бан (в ответ) - Заблокировать пользователя в чате (только владелец)
• х розбан / х разбан (в ответ) - Разблокировать пользователя в чате (только владелец)
• х назначить админа (в ответ) - Назначить администратора (только владелец)
• х снять админа (в ответ) - Снять администратора (только владелец)
• х кто админ - Показать список администраторов чата
• х кто я - Показать информацию о себе и своей роли в чате

🎯 Пользовательские роли (только владелец):
• х создать [название] - Создать пользовательскую роль
• х настроить роль [название] - Настроить права доступа роли
• х назначить [роль] (в ответ) - Назначить роль пользователю
• х удалить роль [название] - Удалить пользовательскую роль

👑 Управление создателем (только владелец):
• х скрыть создателя - Скрыть создателя из списка админов
• х показать создателя - Показать создателя в списке админов
• х фейк создатель (в ответ) - Назначить пользователя фейковым создателем

💰 Покупка армии хамяков:
• купить [количество] - Покупка армии хамяков для клана

ℹ️ Примечания:
• Рулетка работает только в групповых чатах
• Переводы работают только при ответе на сообщение
• Модерация удаляет ссылки и рекламу от обычных пользователей
• Владельцы, администраторы чатов и админ бота освобождены от модерации
• Мут блокирует все сообщения пользователя и удаляет их автоматически
• Мут автоматически снимается по истечении времени
• Команды "х снять мут" и "х размут" позволяют снять мут досрочно
• Бан полностью исключает пользователя из чата (только владелец)
• Разбан возможен только для владельца чата
• Примеры времени для мута: "30 минут", "2 часа", "1 день", "1 неделя"`;

  await bot.sendMessage(chatId, commandsText);
}

async function showSupportContact(chatId: number) {
  const supportText = `📞 Техническая поддержка

Если у вас возникли вопросы или проблемы с ботом, обратитесь к администратору:

👤 @tg_sendo

Мы поможем вам решить любые вопросы!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '👤 Связаться с поддержкой', url: 'https://t.me/tg_sendo' }],
      [{ text: 'Назад к дополнительным настройкам', callback_data: 'additional_menu' }]
    ]
  };

  await bot.sendMessage(chatId, supportText, { reply_markup: keyboard });
}

// Clan system functions
async function showClanMenu(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (userClan) {
      // Пользователь уже в клане
      const menuText = `Система кланов

Вы состоите в клане "${userClan.name}"`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '🏰 Мой клан', callback_data: 'my_clan' }],
          [{ text: '📊 Статистика кланов', callback_data: 'clan_stats' }],
          [{ text: '🛒 Клановый магазин', callback_data: 'clan_shop' }],
          [{ text: '↩️ Назад в главное меню', callback_data: 'back_to_main' }]
        ]
      };

      await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
    } else {
      // Пользователь не в клане
      const menuText = `Система кланов

Выберите что вам нужно:`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '➕ Создать клан', callback_data: 'create_clan' }],
          [{ text: '🔍 Присоединиться к клану', callback_data: 'join_clan' }],
          [{ text: '📊 Статистика кланов', callback_data: 'clan_stats' }],
          [{ text: '🛒 Клановый магазин', callback_data: 'clan_shop' }],
          [{ text: '↩️ Назад в главное меню', callback_data: 'back_to_main' }]
        ]
      };

      await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan menu: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке меню кланов.');
  }
}

async function startClanCreation(chatId: number, user: BotUser) {
  try {
    const userBalance = parseInt(user.hamsters || '0');
    const clanCost = 100000; // 100к хамяфков

    if (userBalance < clanCost) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств для создания клана!\n\n` +
        `Требуется: ${clanCost} хамяфков\n` +
        `Ваш баланс: ${userBalance} хамяфков\n` +
        `Не хватает: ${clanCost - userBalance} хамяфков`
      );
      return;
    }

    await storage.updateBotUser(user.id, {
      registrationStep: 'creating_clan_name'
    });

    await bot.sendMessage(chatId, 
      `Создание клана\n\n` +
      `Стоимость создания: ${clanCost} хамяфков\n\n` +
      `Придумайте название для вашего клана:\n` +
      `• Минимум 3 символа\n` +
      `• Максимум 30 символов\n` +
      `• Русские/английские буквы, цифры и пробелы`
    );
  } catch (error) {
    log(`Error starting clan creation: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании клана.');
  }
}

async function handleClanNameInput(chatId: number, user: BotUser, name: string) {
  try {
    // Валидация названия клана
    if (name.length < 3) {
      await bot.sendMessage(chatId, 'Название клана должно содержать минимум 3 символа. Попробуйте еще раз:');
      return;
    }

    if (name.length > 30) {
      await bot.sendMessage(chatId, 'Название клана не должно превышать 30 символов. Попробуйте еще раз:');
      return;
    }

    if (!/^[a-zA-Zа-яА-Я0-9\s]+$/.test(name)) {
      await bot.sendMessage(chatId, 'Название клана может содержать только русские, латинские буквы, цифры и пробелы. Попробуйте еще раз:');
      return;
    }

    // Проверяем уникальность названия
    const existingClan = await storage.getClanByName(name);
    if (existingClan) {
      await bot.sendMessage(chatId, 'Клан с таким названием уже существует. Выберите другое название:');
      return;
    }

    const clanCost = 100000;
    const userBalance = parseInt(user.hamsters || '0');

    if (userBalance < clanCost) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания клана.');
      await showClanMenu(chatId, user);
      return;
    }

    // Списываем средства
    await storage.addHamsters(user.id, -clanCost);

    // Создаем клан
    const newClan = await storage.createClan({
      name: name,
      ownerId: user.id,
      treasury: '0',
      maxMembers: '10'
    });

    // Добавляем создателя в клан
    await storage.createClanMembership({
      clanId: newClan.id,
      userId: user.id
    });

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, {
      registrationStep: 'none'
    });

    const newBalance = userBalance - clanCost;

    await bot.sendMessage(chatId, 
      `Клан "${name}" успешно создан!\n\n` +
      `Владелец: ${user.nickname}\n` +
      `Участников: 1\n` +
      `Максимум участников: 10\n` +
      `Казна: 0 хамяфков` +
      `\nСписано с баланса: ${clanCost} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков`
    );

    // Показываем информацию о клане
    setTimeout(() => showMyClan(chatId, user), 2000);
  } catch (error) {
    log(`Error handling clan name input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании клана.');
  }
}

async function showJoinClanMenu(chatId: number, user: BotUser) {
  try {
    // Пока что простое сообщение - можно расширить позже
    await bot.sendMessage(chatId, 
      `Вступление в клан\n\n` +
      `Функция вступления в существующие кланы будет добавлена позже.\n` +
      `Пока что вы можете только создать свой клан.`
    );
  } catch (error) {
    log(`Error showing join clan menu: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

async function showMyClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      await showClanMenu(chatId, user);
      return;
    }

    const membersCount = await storage.getClanMembersCount(userClan.id);
    const isOwner = userClan.ownerId === user.id;
    const isDeputy = userClan.deputyId === user.id;
    const isAdmin = isOwner || isDeputy;

    const ownerUser = await storage.getBotUser(userClan.ownerId);
    const deputyUser = userClan.deputyId ? await storage.getBotUser(userClan.deputyId) : null;

    // Проверяем доступность кланового бонуса
    const clanBonusStatus = await getClanBonusStatus(user.telegramId);

    let clanText = `Клан "${userClan.name}"\n\n`;
    clanText += `Владелец: ${ownerUser?.nickname || 'Неизвестен'}\n`;
    if (deputyUser) {
      clanText += `Заместитель: ${deputyUser.nickname}\n`;
    }
    clanText += `Участников: ${membersCount}/${userClan.maxMembers}\n`;
    clanText += `Казна: ${userClan.treasury} хамяфков\n`;
    clanText += `🐹 Армия хамяков: ${userClan.armyHamsters || '0'}`;

    const buttons = [];

    // Кнопка кланового бонуса
    buttons.push([{
      text: clanBonusStatus.available ? 'Клановый бонус (1000)' : `Клановый бонус (${clanBonusStatus.timeLeft})`,
      callback_data: 'claim_clan_bonus'
    }]);

    // Кнопка пополнения казны
    buttons.push([{
      text: 'Пополнить казну',
      callback_data: 'add_to_treasury'
    }]);

    // Кнопка магазина клана
    buttons.push([{
      text: '🛒 Клановый магазин',
      callback_data: 'clan_shop'
    }]);

    // Админские кнопки (владелец и заместитель)
    if (isAdmin) {
      const pendingRequests = await storage.getClanJoinRequests(userClan.id);
      buttons.push([{
        text: pendingRequests.length > 0 ? `Запросы (${pendingRequests.length})` : 'Запросы',
        callback_data: `clan_requests_${userClan.id}`
      }]);

      // Удаление участника (владелец и заместитель)
      buttons.push([{
        text: 'Удалить участника',
        callback_data: `remove_member_${userClan.id}`
      }]);

      // Управление заместителем (только владелец)
      if (isOwner) {
        if (deputyUser) {
          buttons.push([{
            text: 'Снять заместителя',
            callback_data: `remove_deputy_${userClan.id}`
          }]);
        } else {
          buttons.push([{
            text: 'Назначить заместителя',
            callback_data: `set_deputy_${userClan.id}`
          }]);
        }

        buttons.push([{
          text: 'Удалить клан',
          callback_data: 'delete_clan'
        }]);
      } else if (isDeputy) {
        // Заместитель может выйти из клана
        buttons.push([{
          text: 'Выйти из клана',
          callback_data: 'leave_clan'
        }]);
      }
    } else {
      // Обычные участники могут выйти из клана
      buttons.push([{
        text: 'Выйти из клана',
        callback_data: 'leave_clan'
      }]);
    }

    buttons.push([{
      text: 'Назад к кланам',
      callback_data: 'back_to_clan'
    }]);

    const keyboard = { inline_keyboard: buttons };

    await bot.sendMessage(chatId, clanText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing my clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке информации о клане.');
  }
}

async function confirmDeleteClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan || userClan.ownerId !== user.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить этот клан.');
      return;
    }

    const confirmText = `Удаление клана\n\n` +
      `Вы уверены, что хотите удалить клан "${userClan.name}"?\n` +
      `Все данные клана будут безвозвратно утеряны.\n` +
      `Казна клана: ${userClan.treasury} хамяфков будет потеряна.`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, удалить', callback_data: 'confirm_delete_clan' },
          { text: 'Отменить', callback_data: 'cancel_delete_clan' }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error confirming clan deletion: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

async function deleteClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan || userClan.ownerId !== user.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить этот клан.');
      return;
    }

    // Удаляем клан
    const deleted = await storage.deleteClan(userClan.id);

    if (deleted) {
      await bot.sendMessage(chatId, `Клан "${userClan.name}" успешно удален.`);
      setTimeout(() => showClanMenu(chatId, user), 1000);
    } else {
      await bot.sendMessage(chatId, 'Произошла ошибка при удалении клана.');
    }
  } catch (error) {
    log(`Error deleting clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении клана.');
  }
}

// Функция для проверки доступности кланового бонуса
async function getClanBonusStatus(telegramId: string) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      return { available: false, timeLeft: 'Пользователь не найден' };
    }

    const lastClaim = user.lastClanBonusClaim ? parseInt(user.lastClanBonusClaim) : 0;
    const now = Date.now();
    const timeSinceLastClaim = now - lastClaim;
    const bonusCooldown = 12 * 60 * 60 * 1000; // 12 часов

    if (timeSinceLastClaim >= bonusCooldown) {
      return { available: true, timeLeft: '' };
    }

    const timeLeft = bonusCooldown - timeSinceLastClaim;
    const hoursLeft = Math.floor(timeLeft / (60 * 60 * 1000));
    const minutesLeft = Math.floor((timeLeft % (60 * 60 * 1000)) / (60 * 1000));

    return {
      available: false,
      timeLeft: `${hoursLeft}ч ${minutesLeft}м`
    };
  } catch (error) {
    log(`Error getting clan bonus status: ${error}`);
    return { available: false, timeLeft: 'Ошибка' };
  }
}

// Обработка получения кланового бонуса
async function handleClanBonusClaim(telegramId: string, chatId: number) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      await bot.sendMessage(chatId, 'Ошибка: пользователь не найден');
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      return;
    }

    const bonusStatus = await getClanBonusStatus(telegramId);

    if (!bonusStatus.available) {
      await bot.sendMessage(chatId,
        `Клановый бонус недоступен!\n\n` +
        `Осталось ждать: ${bonusStatus.timeLeft}\n` +
        `Следующий клановый бонус: 1000 хамяфков`
      );
      return;
    }

    const bonusAmount = 1000;
    const currentHamsters = parseInt(user.hamsters || '0');
    const newBalance = currentHamsters + bonusAmount;
    const now = Date.now();

    await storage.updateBotUser(user.id, {
      hamsters: newBalance.toString(),
      lastClanBonusClaim: now.toString()
    });

    // Сохраняем информацию о бонусе
    await storage.createClanBonus({
      clanId: userClan.id,
      userId: user.id,
      amount: bonusAmount.toString()
    });

    await bot.sendMessage(chatId,
      `Клановый бонус получен!\n\n` +
      `Получено: ${bonusAmount} хамяфков\n` +
      `Новый баланс: ${newBalance} хамяфков\n\n` +
      `Следующий клановый бонус через 12 часов!`
    );

    log(`User ${user.nickname} claimed clan bonus: ${bonusAmount} hamsters, new balance: ${newBalance}`);

  } catch (error) {
    log(`Error claiming clan bonus: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении кланового бонуса. Попробуйте позже.');
  }
}

// Начать поиск кланов
async function startClanSearch(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'searching_clans'
  });

  await bot.sendMessage(chatId, 
    `Поиск кланов\n\n` +
    `Введите название клана для поиска:\n` +
    `Или введите никнейм владельца клана\n\n` +
    `Примеры:\n` +
    `• Название: МегаКлан\n` +
    `• Владелец: @nickname`
  );
}

// Обработать ввод поиска клана
async function handleClanSearchInput(chatId: number, user: BotUser, searchText: string) {
  try {
    let foundClans = [];

    // Поиск по названию клана
    const clanByName = await storage.getClanByName(searchText);
    if (clanByName) {
      foundClans.push(clanByName);
    } else {
      // Поиск по никнейму владельца (убираем @ если есть)
      const nickname = searchText.startsWith('@') ? searchText.substring(1) : searchText;
      const ownerUser = await storage.getBotUserByNickname(nickname);
      if (ownerUser) {
        const ownerClan = await storage.getUserClan(ownerUser.id);
        if (ownerClan && ownerClan.ownerId === ownerUser.id) {
          foundClans.push(ownerClan);
        }
      }
    }

    // Сбрасываем шаг поиска
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    if (foundClans.length === 0) {
      await bot.sendMessage(chatId, 
        `Клан не найден!\n\n` +
        `Попробуйте другое название или никнейм владельца.`
      );
      setTimeout(() => showClanMenu(chatId, user), 1000);
      return;
    }

    const foundClan = foundClans[0];
    const ownerUser = await storage.getBotUser(foundClan.ownerId);
    const membersCount = await storage.getClanMembersCount(foundClan.id);
    const userClan = await storage.getUserClan(user.id);

    let resultText = `Найденный клан\n\n`;
    resultText += `Название: ${foundClan.name}\n`;
    resultText += `Владелец: ${ownerUser?.nickname || 'Неизвестен'}\n`;
    resultText += `Участников: ${membersCount}/${foundClan.maxMembers}\n`;
    resultText += `Казна: ${foundClan.treasury} хамяфков`;

    const buttons = [];

    // Если пользователь не в клане и клан не полный, показываем кнопку запроса
    if (!userClan && membersCount < parseInt(foundClan.maxMembers)) {
      buttons.push([{
        text: 'Отправить запрос на вступление',
        callback_data: `request_join_${foundClan.id}`
      }]);
    }

    buttons.push([{
      text: 'Назад к кланам',
      callback_data: 'back_to_clan'
    }]);

    const keyboard = { inline_keyboard: buttons };

    await bot.sendMessage(chatId, resultText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error handling clan search: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при поиске клана.');
  }
}

// Показать меню статистики кланов
async function showClanStatsMenu(chatId: number, user: BotUser) {
  const menuText = `Статистика кланов\n\n` +
    `Выберите тип статистики:`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'По казне (хамяфкам)', callback_data: 'clan_stats_treasury' }],
      [{ text: 'Армия хамяков (топ-100)', callback_data: 'clan_stats_army' }],
      [{ text: 'Назад к кланам', callback_data: 'back_to_clan' }]
    ]
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

// Показать статистику кланов по казне
async function showClanStatsByTreasury(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getAllClans();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет созданных кланов.');
      return;
    }

    // Сортируем по казне (от большей к меньшей)
    const sortedClans = allClans.sort((a, b) => 
      parseInt(b.treasury || '0') - parseInt(a.treasury || '0')
    );

    let statsText = `Топ 100 кланов по казне\n\n`;

    // Показываем до 100 кланов
    for (let i = 0; i < Math.min(100, sortedClans.length); i++) {
      const clan = sortedClans[i];
      const membersCount = await storage.getClanMembersCount(clan.id);
      const owner = await storage.getBotUser(clan.ownerId);

      statsText += `${i + 1}. ${clan.name} - ${clan.treasury} хамяфков\n`;
    }

    // Если статистика слишком длинная, разбиваем на части
    if (statsText.length > 4000) {
      // Отправляем первую часть
      const firstPart = statsText.substring(0, 4000);
      const lastNewline = firstPart.lastIndexOf('\n');
      const firstMessage = firstPart.substring(0, lastNewline);

      await bot.sendMessage(chatId, firstMessage);

      // Отправляем остальную часть
      const remainingText = statsText.substring(lastNewline + 1);
      if (remainingText.length > 0) {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, remainingText, { reply_markup: keyboard });
      } else {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, 'Статистика завершена.', { reply_markup: keyboard });
      }
    } else {
      const keyboard = {
        inline_keyboard: [
          [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
        ]
      };
      await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan treasury stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики.');
  }
}

// Показать статистику кланов по армии хамяков
async function showClanStatsByArmy(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getClansByArmyHamsters();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет кланов с армией хамяков.');
      return;
    }

    // Сортируем по армии хамяков (от большей к меньшей)
    // const sortedClans = allClans.sort((a, b) => 
    //   parseInt(b.armyHamsters || '0') - parseInt(a.armyHamsters || '0')
    // );

    let statsText = `🐹 АРМИЯ ХАМЯКОВ - ТОП 100\n\n`;

    // Показываем до 100 кланов
    for (let i = 0; i < Math.min(100, allClans.length); i++) {
      const clan = allClans[i];
      const position = i + 1;
      const armySize = parseInt(clan.armyHamsters || '0');

      if (armySize > 0) {
        const trophy = position === 1 ? '🥇' : position === 2 ? '🥈' : position === 3 ? '🥉' : `${position}.`;
        statsText += `${trophy} ${clan.name} - ${armySize} хамяков\n`;
      }
    }

    if (statsText === `🐹 АРМИЯ ХАМЯКОВ - ТОП 100\n\n`) {
      statsText += 'Пока ни один клан не купил армию хамяков.\n\nБудьте первыми! Купите хамяков в клановом магазине.';
    }

    // Если статистика слишком длинная, разбиваем на части
    if (statsText.length > 4000) {
      const firstPart = statsText.substring(0, 4000);
      const lastNewline = firstPart.lastIndexOf('\n');
      const firstMessage = firstPart.substring(0, lastNewline);

      await bot.sendMessage(chatId, firstMessage);

      const remainingText = statsText.substring(lastNewline + 1);
      if (remainingText.length > 0) {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, remainingText, { reply_markup: keyboard });
      } else {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, 'Статистика завершена.', { reply_markup: keyboard });
      }
    } else {
      const keyboard = {
        inline_keyboard: [
          [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
        ]
      };
      await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan army stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики армии хамяков.');
  }
}

// Показать статистику кланов по участникам
async function showClanStatsByMembers(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getAllClans();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет созданных кланов.');
      return;
    }

    // Получаем количество участников для каждого клана и сортируем
    const clansWithMembers = [];
    for (const clan of allClans) {
      const membersCount = await storage.getClanMembersCount(clan.id);
      clansWithMembers.push({ ...clan, membersCount });
    }

    const sortedClans = clansWithMembers.sort((a, b) => b.membersCount - a.membersCount);

    let statsText = `👥 Топ кланов по участникам\n\n`;

    for (let i = 0; i < Math.min(10, sortedClans.length); i++) {
      const clan = sortedClans[i];
      const owner = await storage.getBotUser(clan.ownerId);

      const position = i + 1;
      const trophy = position === 1 ? '🥇' : position === 2 ? '🥈' : position === 3 ? '🥉' : `${position}.`;

      statsText += `${trophy} ${clan.name}\n`;
      statsText += `   👥 Участников: ${clan.membersCount}/${clan.maxMembers}\n`;
      statsText += `   👑 Владелец: ${owner?.nickname || 'Неизвестен'}\n`;
      statsText += `   💰 Казна: ${clan.treasury} хамяфков\n\n`;
    }

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
      ]
    };

    await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan members stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики.');
  }
}

// Добавить обработку пополнения казны
async function handleAddToTreasury(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'adding_to_treasury'
  });

  await bot.sendMessage(chatId, 
    `Пополнение казны клана\n\n` +
    `Введите сумму хамяфков для пополнения казны:\n` +
    `Минимум: 10 хамяфков`
  );
}

// Показать магазин клана
async function showClanShop(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      await showClanMenu(chatId, user);
      return;
    }

    const isOwner = userClan.ownerId === user.id;
    const isDeputy = userClan.deputyId === user.id;
    const isAdmin = isOwner || isDeputy;

    if (!isAdmin) {
      await bot.sendMessage(chatId, 'Только владелец или заместитель клана может покупать армию хамяков.');
      await showMyClan(chatId, user);
      return;
    }

    const shopText = `🛒 Клановый магазин\n\n` +
                    `⚔️ Армия хамяков\n` +
                    `Цена: 10 хамяфков за 1 боевого хамяка\n\n` +
                    `💰 Казна клана: ${userClan.treasury || '0'} хамяфков\n` +
                    `⚔️ Армия: ${userClan.armyHamsters || '0'} хамяков\n\n` +
                    `Чтобы купить армию хамяков, напишите:\n` +
                    `купить [количество]\n\n` +
                    `Пример: купить 5`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '↩️ Назад к клану', callback_data: 'my_clan' }]
      ]
    };

    await bot.sendMessage(chatId, shopText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan shop: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при показе кланового магазина.');
  }
}

// Начать покупку армии хамяков
async function startBuyArmyHamsters(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'buying_army_hamsters'
  });

  await bot.sendMessage(chatId, 
    `🐹 Покупка армии хамяков\n\n` +
    `Введите количество хамяков для армии, которых хотите купить:\n\n` +
    `💰 Цена: 10 хамяфков = 1 хамяк армии\n` +
    `Минимум: 1 хамяк армии (10 хамяфков)\n\n` +
    `Пример: Чтобы купить 100 хамяков для армии, напишите "100"`
  );
}

async function handleTreasuryInput(chatId: number, user: BotUser, amountText: string) {
  try {
    const amount = parseInt(amountText);

    if (isNaN(amount) || amount < 10) {
      await bot.sendMessage(chatId, 'Неверная сумма! Введите число больше или равное 10:');
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    if (userBalance < amount) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств!\n\n` +
        `Требуется: ${amount} хамяфков\n` +
        `Ваш баланс: ${userBalance} хамяфков`
      );
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    // Списываем с баланса пользователя
    await storage.addHamsters(user.id, -amount);

    // Добавляем в казну клана
    await storage.addToTreasury(userClan.id, amount);

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const newBalance = userBalance - amount;
    const newTreasury = parseInt(userClan.treasury || '0') + amount;

    await bot.sendMessage(chatId, 
      `Казна пополнена!\n\n` +
      `Внесено: ${amount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n` +
      `Казна клана: ${newTreasury} хамяфков`
    );

    // Показываем обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, user), 1500);
  } catch (error) {
    log(`Error handling treasury input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при пополнении казны.');
  }
}

// Обработать покупку армии хамяков
async function handleArmyHamstersInput(chatId: number, user: BotUser, amountText: string) {
  try {
    const armyAmount = parseInt(amountText);

    if (isNaN(armyAmount) || armyAmount < 1) {
      await bot.sendMessage(chatId, 'Неверное количество! Введите число больше или равное 1:');
      return;
    }

    const totalCost = armyAmount * 10; // 1 хамяк армии = 10 хамяфков
    const userBalance = parseInt(user.hamsters || '0');

    if (userBalance < totalCost) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств!\n\n` +
        `Требуется: ${totalCost} хамяфков (${armyAmount} хамяков армии × 10)\n` +
        `Ваш баланс: ${userBalance} хамяфков\n` +
        `Не хватает: ${totalCost - userBalance} хамяфков`
      );
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    // Списываем с баланса пользователя
    await storage.addHamsters(user.id, -totalCost);

    // Добавляем хамяков в армию клана
    await storage.addArmyHamsters(userClan.id, armyAmount);

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const newBalance = userBalance - totalCost;
    const newArmySize = parseInt(userClan.armyHamsters || '0') + armyAmount;

    await bot.sendMessage(chatId, 
      `🐹 АРМИЯ ХАМЯКОВ ПОПОЛНЕНА!\n\n` +
      `Куплено: ${armyAmount} хамяков для армии\n` +
      `Потрачено: ${totalCost} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `⚔️ Размер армии клана: ${newArmySize} хамяков\n\n` +
      `Ваш клан поднялся в рейтинге "Армия хамяков"!`
    );

    // Показываем обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, user), 2000);
  } catch (error) {
    log(`Error handling army hamsters input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при покупке армии хамяков.');
  }
}

// Запрос на вступление в клан
async function requestJoinClan(chatId: number, user: BotUser, clanId: string) {
  try {
    const targetClan = await storage.getClan(clanId);
    if (!targetClan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (userClan) {
      await bot.sendMessage(chatId, 'Вы уже состоите в клане! Сначала покиньте текущий клан.');
      return;
    }

    const membersCount = await storage.getClanMembersCount(clanId);
    if (membersCount >= parseInt(targetClan.maxMembers)) {
      await bot.sendMessage(chatId, 'В клане нет свободных мест.');
      return;
    }

    // Проверяем, не отправлял ли пользователь уже запрос
    const existingRequest = await storage.getUserClanJoinRequest(user.id, clanId);
    if (existingRequest) {
      await bot.sendMessage(chatId, 'Вы уже отправили запрос в этот клан. Ожидайте ответа.');
      return;
    }

    // Создаем запрос на вступление
    const joinRequest = await storage.createClanJoinRequest({
      clanId: clanId,
      userId: user.id
    });

    const clanOwner = await storage.getBotUser(targetClan.ownerId);
    if (!clanOwner) {
      await bot.sendMessage(chatId, 'Владелец клана не найден.');
      return;
    }

    // Отправляем уведомление владельцу и заместителю
    const requestText = `Запрос на вступление в клан!\n\n` +
      `Клан: ${targetClan.name}\n` +
      `От пользователя: ${user.nickname}\n` +
      `ID: ${user.telegramId}\n` +
      `Баланс: ${user.hamsters} хамяфков\n\n` +
      `Принять этого пользователя в клан?`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Принять', callback_data: `accept_join_req_${joinRequest.id}` },
          { text: 'Отклонить', callback_data: `reject_join_req_${joinRequest.id}` }
        ]
      ]
    };

    // Уведомляем владельца
    try {
      await bot.sendMessage(parseInt(clanOwner.telegramId), requestText, { reply_markup: keyboard });
    } catch (error) {
      log(`Could not notify clan owner ${clanOwner.nickname}: ${error}`);
    }

    // Уведомляем заместителя, если есть
    if (targetClan.deputyId) {
      const deputy = await storage.getBotUser(targetClan.deputyId);
      if (deputy) {
        try {
          await bot.sendMessage(parseInt(deputy.telegramId), requestText, { reply_markup: keyboard });
        } catch (error) {
          log(`Could not notify clan deputy ${deputy.nickname}: ${error}`);
        }
      }
    }

    // Уведомляем отправителя запроса
    await bot.sendMessage(chatId, 
      `Запрос отправлен!\n\n` +
      `Ваш запрос на вступление в клан "${targetClan.name}" отправлен администрации клана.\n\n` +
      `Ожидайте ответа.`
    );

    log(`Clan join request created: ${user.nickname} -> ${targetClan.name} (request ID: ${joinRequest.id})`);
  } catch (error) {
    log(`Error requesting clan join: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отправке запроса.');
  }
}

// Принять запрос на вступление в клан
async function acceptClanJoinRequest(chatId: number, admin: BotUser, requestId: string) {
  try {
    // Получаем все запросы и находим нужный
    const allClans = await storage.getAllClans();
    let request = null;

    for (const clan of allClans) {
      const clanRequests = await storage.getClanJoinRequests(clan.id);
      const foundRequest = clanRequests.find(r => r.id === requestId);
      if (foundRequest) {
        request = foundRequest;
        break;
      }
    }

    if (!request || request.status !== 'pending') {
      await bot.sendMessage(chatId, 'Запрос не найден или уже обработан.');
      return;
    }

    const clan = await storage.getClan(request.clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    // Проверяем права администратора
    const isAdmin = await storage.isUserClanAdmin(admin.id, request.clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const requestUser = await storage.getBotUser(request.userId);
    if (!requestUser) {
      await bot.sendMessage(chatId, 'Пользователь не найден.');
      return;
    }

    // Проверяем, что пользователь еще не в клане
    const userClan = await storage.getUserClan(request.userId);
    if (userClan) {
      await bot.sendMessage(chatId, 'Пользователь уже состоит в другом клане.');
      await storage.updateClanJoinRequest(requestId, { 
        status: 'rejected', 
        processedAt: new Date().toISOString(),
        processedBy: admin.id 
      });
      return;
    }

    // Проверяем количество участников
    const membersCount = await storage.getClanMembersCount(request.clanId);
    if (membersCount >= parseInt(clan.maxMembers)) {
      await bot.sendMessage(chatId, 'В клане нет свободных мест.');
      return;
    }

    // Добавляем пользователя в клан
    await storage.createClanMembership({
      clanId: request.clanId,
      userId: request.userId
    });

    // Обновляем статус запроса
    await storage.updateClanJoinRequest(requestId, { 
      status: 'accepted', 
      processedAt: new Date().toISOString(),
      processedBy: admin.id 
    });

    // Уведомляем администратора
    await bot.sendMessage(chatId, 
      `Пользователь ${requestUser.nickname} принят в клан "${clan.name}"!\n\n` +
      `Участников в клане: ${membersCount + 1}/${clan.maxMembers}`
    );

    // Уведомляем нового участника
    try {
      await bot.sendMessage(parseInt(requestUser.telegramId), 
        `Поздравляем!

Вы приняты в клан "${clan.name}"!
Принял: ${admin.nickname}

Добро пожаловать в команду!`
      );
    } catch (error) {
      log(`Could not notify accepted user ${requestUser.nickname}: ${error}`);
    }

    log(`User ${requestUser.nickname} accepted to clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error accepting clan join request: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при принятии запроса.');
  }
}

// Отклонить запрос на вступление в клан
async function rejectClanJoinRequest(chatId: number, admin: BotUser, requestId: string) {
  try {
    // Получаем все запросы и находим нужный
    const allClans = await storage.getAllClans();
    let request = null;

    for (const clan of allClans) {
      const clanRequests = await storage.getClanJoinRequests(clan.id);
      const foundRequest = clanRequests.find(r => r.id === requestId);
      if (foundRequest) {
        request = foundRequest;
        break;
      }
    }

    if (!request || request.status !== 'pending') {
      await bot.sendMessage(chatId, 'Запрос не найден или уже обработан.');
      return;
    }

    const clan = await storage.getClan(request.clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    // Проверяем права администратора
    const isAdmin = await storage.isUserClanAdmin(admin.id, request.clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const requestUser = await storage.getBotUser(request.userId);
    if (!requestUser) {
      await bot.sendMessage(chatId, 'Пользователь не найден.');
      return;
    }

    // Обновляем статус запроса
    await storage.updateClanJoinRequest(requestId, { 
      status: 'rejected', 
      processedAt: new Date().toISOString(),
      processedBy: admin.id 
    });

    // Уведомляем администратора
    await bot.sendMessage(chatId, 
      `Запрос от пользователя ${requestUser.nickname} отклонен.`
    );

    // Уведомляем пользователя
    try {
      await bot.sendMessage(parseInt(requestUser.telegramId), 
        `Ваш запрос на вступление в клан "${clan.name}" отклонен.

Попробуйте найти другой клан или создать свой!`
      );
    } catch (error) {
      log(`Could not notify rejected user ${requestUser.nickname}: ${error}`);
    }

    log(`User ${requestUser.nickname} rejected from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error rejecting clan join request: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отклонении запроса.');
  }
}

// Показать запросы на вступление в клан
async function showClanRequests(chatId: number, admin: BotUser, clanId: string) {
  try {
    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для просмотра запросов этого клана.');
      return;
    }

    const clan = await storage.getClan(clanId);
    const requests = await storage.getClanJoinRequests(clanId);

    if (requests.length === 0) {
      await bot.sendMessage(chatId, 
        `Запросы в клан "${clan?.name}"\n\n` +
        `Нет активных запросов на вступление.`
      );
      return;
    }

    let requestText = `Запросы в клан "${clan?.name}"\n\n`;
    const buttons = [];

    for (const request of requests.slice(0, 10)) {
      const requestUser = await storage.getBotUser(request.userId);
      if (requestUser) {
        requestText += `${requestUser.nickname}\n`;
        requestText += `Баланс: ${requestUser.hamsters} хамяфков\n`;
        requestText += `${new Date(request.requestedAt).toLocaleDateString('ru-RU')}\n\n`;

        buttons.push([
          { text: `Принять ${requestUser.nickname}`, callback_data: `accept_join_req_${request.id}` },
          { text: `Отклонить ${requestUser.nickname}`, callback_data: `reject_join_req_${request.id}` }
        ]);
      }
    }

    buttons.push([{ text: 'Назад к клану', callback_data: 'my_clan' }]);

    const keyboard = { inline_keyboard: buttons };
    await bot.sendMessage(chatId, requestText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan requests: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке запросов.');
  }
}

// Начать назначение заместителя
async function startSetDeputy(chatId: number, owner: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const members = await storage.getClanMembers(clanId);
    if (members.length <= 1) {
      await bot.sendMessage(chatId, 'В клане нет других участников для назначения заместителем.');
      return;
    }

    // Показываем список участников и просим ввести никнейм
    let membersText = `Назначение заместителя\n\nУчастники клана:\n\n`;

    for (const member of members) {
      if (member.userId !== owner.id) { // Исключаем владельца
        const memberUser = await storage.getBotUser(member.userId);
        if (memberUser) {
          // Не показываем владельца клана, если админ - заместитель
          if (clan.ownerId === memberUser.id && owner.id !== clan.ownerId) {
            continue;
          }
          membersText += `${memberUser.nickname}\n`;
        }
      }
    }

    membersText += `\nНапишите никнейм пользователя, которого хотите назначить заместителем:`;

    // Устанавливаем состояние ожидания ввода никнейма заместителя
    await storage.updateBotUser(owner.id, {
      registrationStep: `setting_deputy_${clanId}`
    });

    await bot.sendMessage(chatId, membersText);
  } catch (error) {
    log(`Error starting set deputy: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Снять заместителя
async function removeClanDeputy(chatId: number, owner: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    if (!clan.deputyId) {
      await bot.sendMessage(chatId, 'В клане нет заместителя.');
      return;
    }

    const deputy = await storage.getBotUser(clan.deputyId);
    await storage.setClanDeputy(clanId, null);

    await bot.sendMessage(chatId, 
      `${deputy?.nickname || 'Заместитель'} снят с должности заместителя клана "${clan.name}".`
    );

    if (deputy) {
      try {
        await bot.sendMessage(parseInt(deputy.telegramId), 
          `Вы сняты с должности заместителя клана "${clan.name}".`
        );
      } catch (error) {
        log(`Could not notify removed deputy ${deputy.nickname}: ${error}`);
      }
    }

    // Обновляем информацию о клане
    setTimeout(() => showMyClan(chatId, owner), 1000);
  } catch (error) {
    log(`Error removing clan deputy: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при снятии заместителя.');
  }
}

// Обработать ввод никнейма для назначения заместителем
async function handleDeputyNicknameInput(chatId: number, owner: BotUser, nickname: string) {
  try {
    const registrationStep = owner.registrationStep;
    if (!registrationStep || !registrationStep.startsWith('setting_deputy_')) {
      return;
    }

    const clanId = registrationStep.replace('setting_deputy_', '');

    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      await storage.updateBotUser(owner.id, { registrationStep: 'none' });
      return;
    }

    // Найти пользователя по никнейму
    const deputyUser = await storage.getBotUserByNickname(nickname);
    if (!deputyUser) {
      await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что пользователь состоит в этом клане
    const userClan = await storage.getUserClan(deputyUser.id);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, `Пользователь "${nickname}" не состоит в этом клане. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что это не владелец клана
    if (deputyUser.id === owner.id) {
      await bot.sendMessage(chatId, 'Вы не можете назначить себя заместителем. Попробуйте еще раз:');
      return;
    }

    // Назначить заместителя
    await storage.setClanDeputy(clanId, deputyUser.id);

    // Сбросить состояние
    await storage.updateBotUser(owner.id, { registrationStep: 'none' });

    await bot.sendMessage(chatId, 
      `${deputyUser.nickname} назначен заместителем клана "${clan.name}"!\n\n` +
      `Заместитель получает все права администратора клана, кроме права удаления клана.`
    );

    // Уведомляем нового заместителя
    try {
      await bot.sendMessage(parseInt(deputyUser.telegramId), 
        `Поздравляем!

Вы назначены заместителем клана "${clan.name}"!\n` +
        `Теперь у вас есть права администратора клана.`
      );
    } catch (error) {
      log(`Could not notify new deputy ${deputyUser.nickname}: ${error}`);
    }

    // Показать обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, owner), 1000);

    log(`${deputyUser.nickname} appointed as deputy of clan ${clan.name} by ${owner.nickname}`);
  } catch (error) {
    log(`Error handling deputy nickname input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при назначении заместителя.');
    await storage.updateBotUser(owner.id, { registrationStep: 'none' });
  }
}

// Начать удаление участника
async function startRemoveMember(chatId: number, admin: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const members = await storage.getClanMembers(clanId);
    if (members.length <= 1) {
      await bot.sendMessage(chatId, 'В клане нет других участников для удаления.');
      return;
    }

    // Показываем список участников и просим ввести никнейм
    let membersText = `Удаление участника из клана\n\nУчастники клана:\n\n`;

    for (const member of members) {
      if (member.userId !== admin.id) { // Исключаем администратора
        const memberUser = await storage.getBotUser(member.userId);
        if (memberUser) {
          // Не показываем владельца клана, если админ - заместитель
          if (clan.ownerId === memberUser.id && admin.id !== clan.ownerId) {
            continue;
          }
          membersText += `${memberUser.nickname}\n`;
        }
      }
    }

    membersText += `\nНапишите никнейм участника, которого хотите удалить из клана:`;

    // Устанавливаем состояние ожидания ввода никнейма для удаления
    await storage.updateBotUser(admin.id, {
      registrationStep: `removing_member_${clanId}`
    });

    await bot.sendMessage(chatId, membersText);
  } catch (error) {
    log(`Error starting remove member: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Обработать ввод никнейма для удаления участника
async function handleRemoveMemberNicknameInput(chatId: number, admin: BotUser, nickname: string) {
  try {
    const registrationStep = admin.registrationStep;
    if (!registrationStep || !registrationStep.startsWith('removing_member_')) {
      return;
    }

    const clanId = registrationStep.replace('removing_member_', '');

    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      await storage.updateBotUser(admin.id, { registrationStep: 'none' });
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      await storage.updateBotUser(admin.id, { registrationStep: 'none' });
      return;
    }

    // Найти пользователя по никнейму
    const memberUser = await storage.getBotUserByNickname(nickname);
    if (!memberUser) {
      await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что пользователь состоит в этом клане
    const userClan = await storage.getUserClan(memberUser.id);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, `Пользователь "${nickname}" не состоит в этом клане. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что это не сам администратор
    if (memberUser.id === admin.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить себя из клана. Попробуйте еще раз:');
      return;
    }

    // Заместитель не может удалить владельца
    if (clan.ownerId === memberUser.id && admin.id !== clan.ownerId) {
      await bot.sendMessage(chatId, 'Заместитель не может удалить владельца клана. Попробуйте еще раз:');
      return;
    }

    // Подтверждение удаления
    const confirmText = `Подтверждение удаления участника\n\n` +
      `Участник: ${memberUser.nickname}\n` +
      `Клан: ${clan.name}\n\n` +
      `Вы уверены, что хотите удалить этого участника из клана?`;

    // Используем более короткую callback_data чтобы избежать BUTTON_DATA_INVALID
    const shortCallbackData = `crm_${memberUser.id.slice(-8)}_${clanId.slice(-8)}`;
    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, удалить', callback_data: shortCallbackData },
          { text: 'Отменить', callback_data: 'my_clan' }
        ]
      ]
    };

    // Сбросить состояние
    await storage.updateBotUser(admin.id, { registrationStep: 'none' });

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });

    log(`Remove member confirmation requested: ${memberUser.nickname} from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error handling remove member nickname input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении участника.');
    await storage.updateBotUser(admin.id, { registrationStep: 'none' });
  }
}

// Подтвердить удаление участника
async function confirmRemoveMember(chatId: number, admin: BotUser, memberId: string, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const memberUser = await storage.getBotUser(memberId);
    if (!memberUser) {
      await bot.sendMessage(chatId, 'Участник не найден.');
      return;
    }

    // Проверяем, что участник в клане
    const userClan = await storage.getUserClan(memberId);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, 'Участник не состоит в этом клане.');
      return;
    }

    // Заместитель не может удалить владельца
    if (clan.ownerId === memberId && admin.id !== clan.ownerId) {
      await bot.sendMessage(chatId, 'Заместитель не может удалить владельца клана.');
      return;
    }

    // Если удаляем заместителя, сбрасываем его статус
    if (clan.deputyId === memberId) {
      await storage.setClanDeputy(clanId, null);
    }

    // Удаляем участника из клана
    await storage.removeClanMember(memberId);

    await bot.sendMessage(chatId, 
      `${memberUser.nickname} удален из клана "${clan.name}".\n\n` +
      `Удалил: ${admin.nickname}`
    );

    // Уведомляем удаленного участника
    try {
      await bot.sendMessage(parseInt(memberUser.telegramId), 
        `Вы исключены из клана "${clan.name}".\n\n` +
        `Исключил: ${admin.nickname}`
      );
    } catch (error) {
      log(`Could not notify removed member ${memberUser.nickname}: ${error}`);
    }

    // Обновляем информацию о клане
    setTimeout(() => showMyClan(chatId, admin), 1000);

    log(`${memberUser.nickname} removed from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error confirming remove member: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении участника.');
  }
}

// Подтвердить выход из клана
async function confirmLeaveClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      return;
    }

    // Владелец не может выйти из клана - только удалить его
    if (userClan.ownerId === user.id) {
      await bot.sendMessage(chatId, 'Владелец клана не может выйти из клана. Удалите клан или передайте права другому участнику.');
      return;
    }

    const confirmText = `Выход из клана\n\n` +
      `Вы уверены, что хотите покинуть клан "${userClan.name}"?\n\n` +
      `${userClan.deputyId === user.id ? 'Внимание: Вы потеряете права заместителя клана!' : ''}`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, выйти', callback_data: 'confirm_leave_clan' },
          { text: 'Отменить', callback_data: 'cancel_leave_clan' }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error confirming leave clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Выйти из клана
async function leaveClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      return;
    }

    // Владелец не может выйти из клана
    if (userClan.ownerId === user.id) {
      await bot.sendMessage(chatId, 'Владелец клана не может выйти из клана.');
      return;
    }

    const isDeputy = userClan.deputyId === user.id;

    // Если заместитель выходит, убираем его статус
    if (isDeputy) {
      await storage.setClanDeputy(userClan.id, null);
    }

    // Удаляем участника из клана
    await storage.removeClanMember(user.id);

    await bot.sendMessage(chatId, 
      `Вы покинули клан "${userClan.name}".\n\n` +
      `${isDeputy ? 'Ваши права заместителя сняты.' : ''}`
    );

    // Уведомляем владельца клана
    const owner = await storage.getBotUser(userClan.ownerId);
    if (owner) {
      await bot.sendMessage(owner.telegramId, 
        `${user.nickname} покинул клан "${userClan.name}".\n\n` +
        `${isDeputy ? `${user.nickname} больше не является заместителем.` : ''}`
      );
    }

    // Показываем меню кланов
    setTimeout(() => showClanMenu(chatId, user), 1000);

    log(`${user.nickname} left clan ${userClan.name}${isDeputy ? ' (was deputy)' : ''}`);
  } catch (error) {
    log(`Error leaving clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при выходе из клана.');
  }
}

// Stub functions for missing handlers
async function handleForwardedMessage(chatId: number, user: BotUser, msg: any) {
  if (user.registrationStep !== 'awaiting_post_message') {
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');

  if (adInfo.type !== 'post_view') {
    return;
  }

  // Save the forwarded message content
  const messageText = msg.text || msg.caption || '';
  const channelId = msg.forward_from_chat?.id;
  const messageId = msg.forward_from_message_id;

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      postMessage: messageText,
      channelId: channelId ? channelId.toString() : null,
      messageId: messageId ? messageId.toString() : null
    }),
    registrationStep: 'awaiting_post_price'
  });

  await bot.sendMessage(chatId, `Сообщение сохранено!

Теперь укажите цену за просмотр (от 100 до 500 хамяфков):`);
}

async function handleChannelAdInput(chatId: number, user: BotUser, text: string) {
  // Validate channel link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`);
    return;
  }

  // Check if bot has admin rights in the channel
  const adminCheck = await checkBotAdminRights(text);
  if (!adminCheck.isAdmin) {
    await bot.sendMessage(chatId, `❌ ${adminCheck.message}

Для создания рекламы канала:
1. Добавьте бота в ваш канал
2. Сделайте его администратором
3. Попробуйте снова`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'channel',
      link: text,
      title: title
    }),
    registrationStep: 'awaiting_ad_price'
  });

  await bot.sendMessage(chatId, `✅ Канал принят: ${title}

Бот является администратором и может отслеживать подписки.

Теперь укажите цену за подписчика (от 600 до 2000 хамяфков):`);
}

async function handleChatAdInput(chatId: number, user: BotUser, text: string) {
  // Validate chat link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш чат в формате:
• @chat_name
• https://t.me/chat_name

Пример: @my_chat`);
    return;
  }

  // Check if bot has admin rights in the chat
  const adminCheck = await checkBotAdminRights(text);
  if (!adminCheck.isAdmin) {
    await bot.sendMessage(chatId, `❌ ${adminCheck.message}

Для создания рекламы чата:
1. Добавьте бота в ваш чат
2. Сделайте его администратором
3. Попробуйте снова`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'chat',
      link: text,
      title: title
    }),
    registrationStep: 'awaiting_ad_price'
  });

  await bot.sendMessage(chatId, `✅ Чат принят: ${title}

Бот является администратором и может отслеживать подписки.

Теперь укажите цену за участника (от 600 до 2000 хамяфков):`);
}

async function handlePostViewInput(chatId: number, user: BotUser, text: string) {
  // Validate channel link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'post_view',
      channelLink: text,
      title: title
    }),
    registrationStep: 'awaiting_post_message'
  });

  await bot.sendMessage(chatId, `Канал принят: ${title}

Теперь перешлите сообщение из этого канала, которое должны просматривать пользователи.

Просто перешлите любое сообщение из канала сюда.`);
}

async function handlePostPriceInput(chatId: number, user: BotUser, text: string) {
  const price = parseInt(text);
  const adInfo = JSON.parse(user.password || '{}');

  // Different validation for different ad types
  if (adInfo.type === 'channel' || adInfo.type === 'chat') {
    // For channels and chats: 600-2000 hamsters per subscriber
    if (isNaN(price) || price < 600 || price > 2000) {
      const typeText = adInfo.type === 'channel' ? 'подписчика' : 'участника';
      await bot.sendMessage(chatId, `Неверная цена! Укажите цену от 600 до 2000 хамяфков за ${typeText}.`);
      return;
    }
  } else {
    // For post views: 100-500 hamsters per view
    if (isNaN(price) || price < 100 || price > 500) {
      await bot.sendMessage(chatId, 'Неверная цена! Укажите цену от 100 до 500 хамяфков за просмотр.');
      return;
    }
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      price: price
    }),
    registrationStep: adInfo.type === 'post_view' ? 'awaiting_post_views' : 'awaiting_ad_subscribers'
  });

  if (adInfo.type === 'post_view') {
    await bot.sendMessage(chatId, `Цена установлена: ${price} хамяфков за просмотр.

Сколько просмотров вам нужно? (минимум 1):`);
  } else {
    const typeText = adInfo.type === 'channel' ? 'подписчиков' : 'участников';
    await bot.sendMessage(chatId, `Цена установлена: ${price} хамяфков за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}.

Сколько ${typeText} вам нужно? (минимум 1):`);
  }
}

async function handleAdSubscribersInput(chatId: number, user: BotUser, text: string) {
  const subscribers = parseInt(text);

  if (isNaN(subscribers) || subscribers < 1) {
    await bot.sendMessage(chatId, 'Неверное количество подписчиков! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 600;
  const totalAmount = subscribers * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalAmount > userBalance) {
    await bot.sendMessage(chatId, 
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalAmount - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      subscribers: subscribers,
      totalAmount: totalAmount
    }),
    registrationStep: 'awaiting_ad_confirmation'
  });

  const typeText = adInfo.type === 'channel' ? 'канала' : 'чата';
  const subscriberText = adInfo.type === 'channel' ? 'подписчиков' : 'участников';

  const confirmText = `Подтверждение рекламы ${typeText}

${adInfo.type === 'channel' ? 'Канал' : 'Чат'}: ${adInfo.title}
Цена за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}: ${adInfo.price} хамяфков
Количество ${subscriberText}: ${subscribers}
Общая стоимость: ${totalAmount} хамяфков

Средства (${totalAmount} хамяфков) будут списаны с вашего баланса после подтверждения.`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать рекламу', callback_data: 'confirm_ad_creation' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function handlePostViewsInput(chatId: number, user: BotUser, text: string) {
  const views = parseInt(text);

  if (isNaN(views) || views < 1) {
    await bot.sendMessage(chatId, 'Неверное количество просмотров! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 100;
  const totalAmount = views * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalAmount > userBalance) {
    await bot.sendMessage(chatId, 
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalAmount - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      views: views,
      totalAmount: totalAmount
    }),
    registrationStep: 'awaiting_post_view_confirmation'
  });

  const confirmText = `Подтверждение рекламы просмотра постов

Канал: ${adInfo.title}
Сообщение: [Сохранено]
Цена за просмотр: ${adInfo.price} хамяфков
Количество просмотров: ${adInfo.views}
Общая стоимость: ${adInfo.totalAmount} хамяфков

Средства (${adInfo.totalAmount} хамяфков) будут списаны с вашего баланса после подтверждения.`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать рекламу', callback_data: 'confirm_post_view_ad' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function confirmPassword(chatId: number, user: BotUser) {
  // Stub implementation
  log('confirmPassword called');
}

async function rejectPassword(chatId: number, user: BotUser) {
  // Stub implementation  
  log('rejectPassword called');
}

async function checkAdminRights(chatId: number, user: BotUser) {
  // Stub implementation
  log('checkAdminRights called');
}

async function confirmAdCreation(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.link || !adInfo.subscribers || !adInfo.totalAmount) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalAmount = parseInt(adInfo.totalAmount);

    if (totalAmount > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalAmount);

    // Create the ad task
    const newTask = await storage.createAdTask({
      creatorId: user.id,
      type: adInfo.type,
      title: adInfo.title || adInfo.link,
      link: adInfo.link,
      rewardPerSubscriber: adInfo.price.toString(),
      subscribersNeeded: adInfo.subscribers.toString(),
      subscribersGot: '0',
      totalAmount: adInfo.totalAmount.toString(),
      remainingAmount: adInfo.totalAmount.toString(),
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalAmount;
    const typeText = adInfo.type === 'channel' ? 'канал' : 'чат';

    await bot.sendMessage(chatId, 
      `✅ Реклама ${typeText}а создана!\n\n` +
      `${adInfo.type === 'channel' ? 'Канал' : 'Чат'}: ${adInfo.title}\n` +
      `Цена за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}: ${adInfo.price} хамяфков\n` +
      `Нужно ${adInfo.type === 'channel' ? 'подписчиков' : 'участников'}: ${adInfo.subscribers}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание активно и доступно другим пользователям!`
    );

    // Notify admin about new ad
    await notifyAdminAdCreated(user, adInfo, adInfo.title);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming ad creation: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании рекламы.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function confirmPostViewAd(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.channelLink || !adInfo.views || !adInfo.totalAmount) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalAmount = parseInt(adInfo.totalAmount);

    if (totalAmount > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalAmount);

    // Create the post view ad task
    const newTask = await storage.createAdTask({
      creatorId: user.id,
      type: 'post_view',
      title: `Просмотр поста из ${adInfo.title}`,
      link: adInfo.channelLink,
      rewardPerSubscriber: adInfo.price.toString(),
      subscribersNeeded: adInfo.views.toString(),
      subscribersGot: '0',
      totalAmount: adInfo.totalAmount.toString(),
      remainingAmount: adInfo.totalAmount.toString(),
      isActive: true,
      createdAt: new Date().toISOString(),
      postMessage: adInfo.postMessage || null,
      channelId: adInfo.channelId || null,
      messageId: adInfo.messageId || null
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalAmount;

    await bot.sendMessage(chatId, 
      `✅ Реклама просмотра постов создана!\n\n` +
      `Канал: ${adInfo.title}\n` +
      `Цена за просмотр: ${adInfo.price} хамяфков\n` +
      `Нужно просмотров: ${adInfo.views}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание активно и доступно другим пользователям!`
    );

    // Notify admin about new post view ad
    await notifyAdminPostViewAdCreated(user, adInfo);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming post view ad: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании рекламы.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function handleRoleConfiguration(chatId: number, userId: string, roleId: string) {
  try {
    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.sendMessage(chatId, 'Роль не найдена.');
      return;
    }

    // Check if the user is the owner of the chat where the role was created
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли.');
      return;
    }

    // Show role configuration menu with inline keyboard
    const permissions = JSON.parse(role.permissions || '[]');
    const keyboard = {
      inline_keyboard: [
        [
          {
            text: permissions.includes('mute') ? '✅ Мут' : '❌ Мут',
            callback_data: `toggle_perm_${roleId}_mute`
          }
        ],
        [
          {
            text: permissions.includes('ban') ? '✅ Бан' : '❌ Бан',
            callback_data: `toggle_perm_${roleId}_ban`
          }
        ],
        [
          {
            text: permissions.includes('manage_ads') ? '✅ Управление рекламой' : '❌ Управление рекламой',
            callback_data: `toggle_perm_${roleId}_manage_ads`
          }
        ],
        [
          {
            text: '✅ Сохранить настройки',
            callback_data: `save_role_${roleId}`
          }
        ]
      ]
    };

    await bot.sendMessage(chatId, 
      `🎯 Настройка роли "${role.displayName}"\n\n` +
      `Выберите разрешения для этой роли:\n\n` +
      `• Мут - команды "х мут" и "х размут"\n` +
      `• Бан - команды "х бан" и "х разбан"\n` +
      `• Управление рекламой - команды "х отключить рекламу" и "х включить рекламу"\n\n` +
      `Нажмите на кнопки для включения/отключения разрешений:`,
      {
        reply_markup: keyboard
      }
    );

    log(`Role configuration shown in chat for role ${roleId} to user ${userId}`);
  } catch (error: any) {
    log(`Error showing role configuration in chat: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке настроек роли.');
  }
}

async function showRoleConfigurationInChat(chatId: number, userId: string, roleId: string) {
  return await handleRoleConfiguration(chatId, userId, roleId);
}

export { bot };
</new_str>
</changes>
<replit_final_file>
import TelegramBot from 'node-telegram-bot-api';
import { storage } from './storage';
import { log } from './vite';
import type { BotUser, AdTask } from '@shared/schema';
import { promises as fs } from 'fs';
import { join } from 'path';
import { randomUUID } from 'crypto';
import { notifyAdminError as notifyError, notifyAdminTaskCreated, notifyAdminUserRegistered, notifyAdminClanCreated, notifyAdminClanDeleted, notifyAdminPenalty } from './notifications';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '7835836644:AAGbTQg8B6tRyW4OHJSD04CRamiLz90XDKY';
const ADMIN_ID = '5286005736'; // Admin Telegram ID

// Bonus system constants
const BONUS_AMOUNT = 2500;
const BONUS_COOLDOWN = 12 * 60 * 60 * 1000; // 12 hours in milliseconds

// Admin notification functions are now in notifications.ts

// Check bonus availability for user using database storage
async function getBonusStatus(telegramId: string) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      return { available: false, timeLeft: 'Пользователь не найден' };
    }

    const lastClaim = user.lastBonusClaim ? parseInt(user.lastBonusClaim) : 0;
    const now = Date.now();
    const timeSinceLastClaim = now - lastClaim;

    if (timeSinceLastClaim >= BONUS_COOLDOWN) {
      return { available: true, timeLeft: '' };
    }

    const timeLeft = BONUS_COOLDOWN - timeSinceLastClaim;
    const hoursLeft = Math.floor(timeLeft / (60 * 60 * 1000));
    const minutesLeft = Math.floor((timeLeft % (60 * 60 * 1000)) / (60 * 1000));

    return {
      available: false,
      timeLeft: `${hoursLeft}ч ${minutesLeft}м`
    };
  } catch (error) {
    log(`Error getting bonus status: ${error}`);
    return { available: false, timeLeft: 'Ошибка' };
  }
}

// Handle bonus claim
async function handleBonusClaim(telegramId: string, chatId: number) {
  const bonusStatus = await getBonusStatus(telegramId);

  if (!bonusStatus.available) {
    await bot.sendMessage(chatId,
      `❌ Бонус недоступен!\n\n` +
      `⏰ Осталось ждать: ${bonusStatus.timeLeft}\n` +
      `💰 Следующий бонус: ${BONUS_AMOUNT} хамяфков`
    );
    return;
  }

  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      await bot.sendMessage(chatId, 'Ошибка: пользователь не найден');
      return;
    }

    const currentHamsters = parseInt(user.hamsters || '0');
    const newBalance = currentHamsters + BONUS_AMOUNT;
    const now = Date.now();

    await storage.updateBotUser(user.id, {
      hamsters: newBalance.toString(),
      lastBonusClaim: now.toString()
    });

    await bot.sendMessage(chatId,
      `🎉 БОНУС ПОЛУЧЕН! 🎉\n\n` +
      `💰 Получено: ${BONUS_AMOUNT} хамяфков\n` +
      `💵 Новый баланс: ${newBalance} хамяфков\n\n` +
      `⏰ Следующий бонус через 12 часов!`
    );

    log(`User ${user.nickname} claimed bonus: ${BONUS_AMOUNT} hamsters, new balance: ${newBalance}`);

  } catch (error) {
    log(`Error claiming bonus: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении бонуса. Попробуйте позже.');
  }
}

if (!BOT_TOKEN) {
  throw new Error('TELEGRAM_BOT_TOKEN environment variable is required');
}

// Create bot instance
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Bot message handlers
export function setupBot() {
  log('Setting up Telegram bot...');

  // Handle admin commands
  bot.onText(/\/admin_give_hamsters (\d+) (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const adminId = msg.from?.id.toString() || '';

    // Check if user is admin
    if (adminId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для выполнения этой команды.');
      return;
    }

    const amountStr = match?.[1];
    const nickname = match?.[2];

    if (!amountStr || !nickname) {
      await bot.sendMessage(chatId, 'Неверный формат команды. Используйте: /admin_give_hamsters <сумма> <никнейм>');
      return;
    }

    // Handle large numbers properly
    const amount = BigInt(amountStr);

    if (amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма. Используйте: /admin_give_hamsters <сумма> <никнейм>');
      return;
    }

    try {
      const user = await storage.getBotUserByNickname(nickname);
      if (!user) {
        await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден.`);
        return;
      }

      // Set exact balance instead of adding to avoid scientific notation
      const updatedUser = await storage.updateBotUser(user.id, { hamsters: amountStr });
      if (updatedUser) {
        await bot.sendMessage(chatId,
          `Выдано ${amountStr} хамяфков пользователю ${nickname}.\n` +
          `Новый баланс: ${updatedUser.hamsters} хамяфков.`
        );

        // Notify user about the bonus
        try {
          await bot.sendMessage(user.telegramId,
            `🎉 Вы получили ${amountStr} хамяфков от администратора!\n` +
            `Ваш новый баланс: ${updatedUser.hamsters} хамяфков.`
          );
        } catch (error) {
          // Ignore if can't send private message
        }

        log(`Admin gave ${amountStr} hamsters to ${nickname}`);
      } else {
        await bot.sendMessage(chatId, 'Произошла ошибка при выдаче хамяфков.');
      }
    } catch (error) {
      log(`Error in admin give hamsters: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка при выполнении команды.');
    }
  });

  // Handle admin balance check
  bot.onText(/\/admin_balance (.+)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const adminId = msg.from?.id.toString() || '';

    // Check if user is admin
    if (adminId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для выполнения этой команды.');
      return;
    }

    const nickname = match && match[1] ? match[1] : '';

    try {
      const user = await storage.getBotUserByNickname(nickname);
      if (!user) {
        await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден.`);
        return;
      }

      await bot.sendMessage(chatId,
        `Баланс пользователя ${nickname}:\n` +
        `${user.hamsters} хамяфков\n` +
        `ID: ${user.telegramId}\n` +
        `Зарегистрирован: ${user.isRegistered ? 'Да' : 'Нет'}`
      );

      log(`Admin checked balance for ${nickname}: ${user.hamsters} hamsters`);
    } catch (error) {
      log(`Error in admin balance check: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка при выполнении команды.');
    }
  });

  // Handle /menu command
  bot.onText(/\/menu/, async (msg) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);

      if (!user || !user.isRegistered) {
        await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Используйте /start для регистрации.');
        return;
      }

      await showMainMenu(chatId, user.nickname);
    } catch (error: any) {
      log(`Error handling /menu command: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle /admin_menu command for admins
  bot.onText(/\/admin_menu/, async (msg) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';

    if (telegramId !== ADMIN_ID) {
      await bot.sendMessage(chatId, 'У вас нет прав для доступа к админ панели.');
      return;
    }

    try {
      await showAdminMenu(chatId);
    } catch (error: any) {
      log(`Error handling /admin_menu command: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle /start command
  bot.onText(/\/start(.*)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const firstName = msg.from?.first_name || '';
    const lastName = msg.from?.last_name || '';
    const username = msg.from?.username || '';
    const referralCode = match && match[1] ? match[1].trim() : null;

    try {
      // Check if user already exists
      let user = await storage.getBotUserByTelegramId(telegramId);

      if (!user) {
        // Handle referral if provided
        let referredBy = null;
        if (referralCode) {
          const referrer = await storage.getBotUserByReferralCode(referralCode);
          if (referrer && referrer.telegramId !== telegramId) {
            referredBy = referrer.id;
          }
        }

        // Create new user
        user = await storage.createBotUser({
          telegramId,
          nickname: '',
          firstName,
          lastName,
          username,
          isRegistered: false,
          registrationStep: 'none',
          hamsters: '0',
          referredBy
        });

        // If user was referred, notify about bonus (will be given after registration)
        if (referredBy) {
          await bot.sendMessage(chatId, 'Добро пожаловать! Вы были приглашены другом. После регистрации вы и ваш друг получите бонусы!');
        }
      }

      // Handle role configuration parameter
      if (referralCode && referralCode.startsWith('configure_role_')) {
        const roleId = referralCode.replace('configure_role_', '');
        await handleRoleConfiguration(chatId, telegramId, roleId);
        return;
      }

      if (user.isRegistered) {
        // Show main menu for registered users
        await showMainMenu(chatId, user.nickname);
      } else {
        // Show registration choice
        await showRegistrationChoice(chatId);
      }
    } catch (error: any) {
      log(`Error handling /start command: ${error}`);
      await notifyError('Ошибка в команде /start', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle all messages for logging and web interface integration
  bot.on('message', async (msg) => {
    const chatId = msg.chat.id.toString();
    const telegramId = msg.from?.id.toString() || '';
    const userName = msg.from?.first_name || msg.from?.username || 'Неизвестно';
    const messageText = msg.text || msg.caption || '';
    const messageType = msg.photo ? 'photo' : msg.document ? 'document' : msg.video ? 'video' : 'text';

    // Save message to database
    try {
      await storage.createMessage({
        telegramChatId: chatId,
        telegramUserId: telegramId,
        userName,
        messageText,
        messageType,
        isFromBot: false
      });

      // Create or update chat information
      let chat = await storage.getChat(chatId);
      if (!chat) {
        await storage.createChat({
          telegramChatId: chatId,
          chatTitle: msg.chat.title || (msg.chat.type === 'private' ? userName : 'Приватный чат'),
          chatType: msg.chat.type,
          isActive: true
        });
      } else {
        await storage.updateChat(chatId, {
          lastActivity: new Date().toISOString(),
          isActive: true
        });
      }
    } catch (error) {
      log(`Error saving message: ${error}`);
    }

    // Handle commands
    if (msg.text?.startsWith('/')) return;

    const text = msg.text || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);

      if (!user) return;

      // Handle forwarded messages for post view ads (only in private chats)
      if (msg.chat.type === 'private' && msg.forward_from_chat && user.registrationStep === 'awaiting_post_message') {
        await handleForwardedMessage(Number(chatId), user, msg);
        return;
      }

      // In group chats, handle commands and moderation
      if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
        // Check if user is muted - restrict permissions and delete messages
        const activeMute = await storage.getActiveMute(chatId, telegramId);
        if (activeMute) {
          // Delete the message from muted user
          try {
            await bot.deleteMessage(chatId, msg.message_id);
            log(`Message deleted from muted user ${telegramId} in chat ${chatId}`);
          } catch (error) {
            log(`Could not delete message from muted user ${telegramId}: ${error}`);
          }

          // Also restrict user permissions
          try {
            await bot.restrictChatMember(chatId, parseInt(telegramId), {
              permissions: {
                can_send_messages: false,
                can_send_media_messages: false,
                can_send_other_messages: false,
                can_add_web_page_previews: false,
                can_send_polls: false,
                can_invite_users: false,
                can_pin_messages: false,
                can_change_info: false
              }
            });
            log(`User ${telegramId} is muted - permissions restricted in chat ${chatId}`);
          } catch (error) {
            log(`Could not restrict user permissions for ${telegramId}: ${error}`);
          }
          return;
        }
        // Check for anti-spam toggle commands (owner only)
        if (text.toLowerCase() === 'х отключить рекламу') {
          await handleAntiSpamToggle(msg, true); // Enable moderation (delete links)
          return;
        }

        if (text.toLowerCase() === 'х включить рекламу') {
          await handleAntiSpamToggle(msg, false); // Disable moderation (allow links)
          return;
        }

        // Check for balance request (just "х")
        if (text.toLowerCase() === 'х') {
          await handleBalanceCheck(msg);
          return;
        }

        // Check for roulette bet on red (х к 100)
        if (text.toLowerCase().match(/^х\s*к\s*(\d+)$/)) {
          await handleRouletteBet(msg);
          return;
        }

        // Check for roulette bet on black (х ч 100)
        if (text.toLowerCase().match(/^х\s*ч\s*(\d+)$/)) {
          await handleRouletteBet(msg);
          return;
        }

        // Check for roulette spin (х го)
        if (text.toLowerCase() === 'х го') {
          await handleRouletteSpin(msg);
          return;
        }

        // Check for mute command (х мут время причина)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+мут\s+/)) {
          await handleMuteCommand(msg);
          return;
        }

        // Check for admin appointment (х назначить админа / х админ)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+(назначить\s+админа?|админ)$/)) {
          await handleAppointAdmin(msg);
          return;
        }

        // Check for admin list command (х кто админ)
        if (text.toLowerCase() === 'х кто админ') {
          await handleShowAdmins(msg);
          return;
        }

        // Check for user info command (х кто я)
        if (text.toLowerCase() === 'х кто я') {
          await handleShowMyInfo(msg);
          return;
        }

        // Check for remove admin command (х снять админа)
        if (msg.reply_to_message && text.toLowerCase() === 'х снять админа') {
          await handleRemoveAdmin(msg);
          return;
        }

        // Check for ban command (х бан)
        if (msg.reply_to_message && text.toLowerCase() === 'х бан') {
          await handleBanCommand(msg);
          return;
        }

        // Check for unban command (х розбан / х разбан)
        if (msg.reply_to_message && (text.toLowerCase() === 'х розбан' || text.toLowerCase() === 'х разбан')) {
          await handleUnbanCommand(msg);
          return;
        }

        // Check for unmute commands (х снять мут, х размут)
        if (msg.reply_to_message && (text.toLowerCase() === 'х снять мут' || text.toLowerCase() === 'х размут')) {
          await handleUnmuteCommand(msg);
          return;
        }

        // Check for hide creator command (х скрыть создателя)
        if (text.toLowerCase() === 'х скрыть создателя') {
          await handleHideCreator(msg);
          return;
        }

        // Check for show creator command (х показать создателя)
        if (text.toLowerCase() === 'х показать создателя') {
          await handleShowCreator(msg);
          return;
        }

        // Check for fake creator command (х фейк создатель)
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+фейк\s+создатель$/)) {
          await handleFakeCreator(msg);
          return;
        }

        // Check for create custom role command (х создать [название])
        if (text.toLowerCase().match(/^х\s+создать\s+.+$/)) {
          await handleCreateCustomRole(msg);
          return;
        }

        // Check for assign custom role command (х назначить [роль])
        if (msg.reply_to_message && text.toLowerCase().match(/^х\s+назначить\s+.+$/)) {
          await handleAssignCustomRole(msg);
          return;
        }

        // Check for role configuration command (х настроить роль [название])
        if (text.toLowerCase().match(/^х\s+настроить\s+роль\s+/)) {
          await handleRoleConfigurationCommand(msg);
          return;
        }

        // Check for role deletion command (х удалить роль [название])
        if (text.toLowerCase().match(/^х\s+удалить\s+роль\s+/)) {
          await handleRoleDelete(msg);
          return;
        }

        // Check for role configuration command (х настроить роль [название])
        if (text.toLowerCase().match(/^х\s+настроить\s+роль\s+/)) {
          await handleRoleConfigurationCommand(msg);
          return;
        }

        // Check for hamsters transfer (х + amount + reply)
        if (msg.reply_to_message && text.toLowerCase().startsWith('х ')) {
          await handleHamstersTransfer(msg);
          return;
        }

        // Check for spam links and moderate them
        await handleAntiSpamModeration(msg);

        // Ignore all other messages in group chats
        return;
      }

      // Only handle bot interactions in private chats
      if (msg.chat.type === 'private') {
        // Handle menu button clicks (only in private chats)
        if (text === 'Профиль' && user.isRegistered) {
          await showProfile(Number(chatId), user);
          return;
        }

        if (text === 'Зарабатывать' && user.isRegistered) {
          await showEarnMenu(Number(chatId), user);
          return;
        }

        if (text === 'Рекламировать' && user.isRegistered) {
          await showAdvertiseMenu(Number(chatId), user);
          return;
        }

        if (text === 'Клан' && user.isRegistered) {
          await showClanMenu(Number(chatId), user);
          return;
        }

        // Handle registration/editing states (only in private chats)
        if (user.registrationStep === 'awaiting_nickname') {
          await handleNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_password') {
          await handlePasswordInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_password_confirm') {
          await handlePasswordConfirmation(Number(chatId), user, text);
        } else if (user.registrationStep === 'changing_nickname') {
          await handleNicknameChange(Number(chatId), user, text);
        } else if (user.registrationStep === 'changing_password') {
          await handlePasswordChange(Number(chatId), user, text);
        } else if (user.registrationStep === 'login_nickname') {
          await handleLoginNickname(Number(chatId), user, text);
        } else if (user.registrationStep === 'login_password') {
          await handleLoginPassword(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_ad_channel') {
          await handleChannelAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_ad_chat') {
          await handleChatAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_post_view') {
          await handlePostViewInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_post_message') {
          // Handle forwarded messages for post view
          return;
        } else if (user.registrationStep === 'awaiting_post_price') {
          await handlePostPriceInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_post_views') {
          await handlePostViewsInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_ad_price') {
          // Check ad type to call correct price handler
          const adInfo = JSON.parse(user.password || '{}');
          if (adInfo.type === 'reaction') {
            await handleReactionPriceInput(Number(chatId), user, text);
          } else {
            await handlePostPriceInput(Number(chatId), user, text);
          }
        } else if (user.registrationStep === 'awaiting_reaction_price') {
          await handleReactionPriceInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_reaction_count') {
          await handleReactionCountInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_ad_subscribers') {
          await handleAdSubscribersInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'creating_reaction_ad' || user.registrationStep === 'awaiting_reaction_link') {
          await handleReactionAdInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'awaiting_reaction_photo') {
          await handleReactionPhotoInput(Number(chatId), user, msg);
        } else if (user.registrationStep === 'awaiting_reaction_proof') {
          await handleReactionProofInput(Number(chatId), user, msg);
        } else if (user.registrationStep && user.registrationStep.startsWith('awaiting_reaction_proof_')) {
          await handleReactionProofInput(Number(chatId), user, msg);
        } else if (user.registrationStep === 'awaiting_post_view_confirmation') {
          // Handle confirmation - this should be handled by callback buttons
          return;
        } else if (user.registrationStep === 'awaiting_ad_confirmation') {
          // Handle confirmation - this should be handled by callback buttons
          return;
        } else if (user.registrationStep === 'creating_clan_name') {
          await handleClanNameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'adding_to_treasury') {
          await handleTreasuryInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'searching_clans') {
          await handleClanSearchInput(Number(chatId), user, text);
        } else if (user.registrationStep && user.registrationStep.startsWith('setting_deputy_')) {
          await handleDeputyNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep && user.registrationStep.startsWith('removing_member_')) {
          await handleRemoveMemberNicknameInput(Number(chatId), user, text);
        } else if (user.registrationStep === 'buying_army_hamsters') {
          await handleArmyHamstersInput(Number(chatId), user, text);
        }
      }

      // Apply anti-spam moderation in group chats after all command processing
      if (msg.chat.type === 'group' || msg.chat.type === 'supergroup') {
        await handleAntiSpamModeration(msg);
      }
    } catch (error: any) {
      log(`Error handling message: ${error}`);
      await notifyError('Ошибка при обработке сообщения', error.toString(), telegramId);
      // Only send error messages in private chats
      if (msg.chat.type === 'private') {
        await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
      }
    }
  });

  // Handle callback queries (button presses)
  bot.on('callback_query', async (callbackQuery) => {
    const chatId = callbackQuery.message?.chat.id;
    const telegramId = callbackQuery.from.id.toString();
    const data = callbackQuery.data;

    if (!chatId || !data) return;

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);
      if (!user) return;

      await bot.answerCallbackQuery(callbackQuery.id);

      switch (data) {
        case 'confirm_password':
          await confirmPassword(Number(chatId), user);
          break;
        case 'reject_password':
          await rejectPassword(Number(chatId), user);
          break;
        case 'change_nickname':
          await startNicknameChange(chatId, user);
          break;
        case 'change_password':
          await startPasswordChange(chatId, user);
          break;
        case 'delete_account':
          await confirmDeleteAccount(chatId, user);
          break;
        case 'confirm_delete':
          await deleteAccount(chatId, user);
          break;
        case 'cancel_delete':
          await showAdditionalMenu(chatId);
          break;
        case 'back_to_profile':
          await showProfile(chatId, user);
          break;
        case 'referral_link':
          await showReferralLink(chatId, user);
          break;
        case 'create_account':
          // Check account limit before allowing new registration
          const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
          const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;
          if (registeredCount >= 3) {
            await bot.sendMessage(chatId, 'Вы уже создали максимальное количество аккаунтов (3). Удалите один из существующих аккаунтов, чтобы создать новый.');
            await showAdditionalMenu(chatId);
            return;
          }

          // Create new unregistered user for this telegram account
          const newUser = await storage.createBotUser({
            telegramId,
            nickname: '',
            firstName: user.firstName,
            lastName: user.lastName,
            username: user.username,
            isRegistered: false,
            registrationStep: 'awaiting_nickname',
            hamsters: '0'
          });

          await startNewRegistration(chatId);
          break;
        case 'advertise_channel':
          await startChannelAd(chatId, user);
          break;
        case 'advertise_chat':
          await startChatAd(chatId, user);
          break;
        case 'advertise_post_view':
          await startPostViewAd(chatId, user);
          break;
        case 'advertise_reaction':
          await startReactionAd(chatId, user);
          break;
        case 'reaction_type_1':
          await handleReactionType(chatId, user, 1);
          break;
        case 'reaction_type_2':
          await handleReactionType(chatId, user, 2);
          break;
        case 'check_admin_rights':
          await checkAdminRights(Number(chatId), user);
          break;
        case 'confirm_ad':
          await confirmAdCreation(chatId, user);
          break;
        case 'confirm_ad_creation':
          await confirmAdCreation(chatId, user);
          break;
        case 'confirm_post_view_ad':
          await confirmPostViewAd(chatId, user);
          break;
        case 'confirm_reaction_ad':
          await confirmReactionAd(chatId, user);
          break;
        case 'cancel_ad':
          await showAdvertiseMenu(chatId, user);
          break;
        case 'back_to_earn':
          await showEarnMenu(chatId, user);
          break;
        case 'earn_channels':
          await showEarnChannels(chatId, user);
          break;
        case 'earn_chats':
          await showEarnChats(chatId, user);
          break;
        case 'earn_post_views':
          await showEarnPostViews(chatId, user);
          break;
        case 'earn_reactions':
          await showEarnReactions(chatId, user);
          break;
        case 'back_to_main':
          await showMainMenu(chatId, user.nickname);
          break;
        case 'back_to_advertise':
          await showAdvertiseMenu(chatId, user);
          break;
        case 'view_appeals':
          await showAppeals(chatId);
          break;
        case 'login_account':
          await startLogin(chatId);
          break;
        case 'register_new':
          // Check account limit before allowing new registration
          const existingAccounts = await storage.getBotUsersByTelegramId(telegramId);
          if (existingAccounts.length >= 3) {
            await bot.sendMessage(chatId, 'Вы уже создали максимальное количество аккаунтов (3). Удалите один из существующих аккаунтов, чтобы создать новый.');
            await showRegistrationChoice(chatId);
            return;
          }
          await startNewRegistration(chatId);
          await storage.updateBotUser(user.id, { registrationStep: 'awaiting_nickname' });
          break;
        case 'switch_accounts':
          await showAccountSwitcher(chatId, telegramId);
          break;
        case 'claim_bonus':
          await handleBonusClaim(telegramId, chatId);
          break;
        case 'donate_menu':
          await showDonateMenu(chatId);
          break;
        case 'additional_menu':
          await showAdditionalMenu(chatId);
          break;
        case 'show_commands':
          await showCommands(chatId, user);
          break;
        case 'support_contact':
          await showSupportContact(chatId);
          break;
        case 'clan_menu':
          await showClanMenu(chatId, user);
          break;
        case 'create_clan':
          await startClanCreation(chatId, user);
          break;
        case 'join_clan':
          await showJoinClanMenu(chatId, user);
          break;
        case 'my_clan':
          await showMyClan(chatId, user);
          break;
        case 'delete_clan':
          await confirmDeleteClan(chatId, user);
          break;
        case 'confirm_delete_clan':
          await deleteClan(chatId, user);
          break;
        case 'cancel_delete_clan':
          await showMyClan(chatId, user);
          break;
        case 'leave_clan':
          await confirmLeaveClan(chatId, user);
          break;
        case 'confirm_leave_clan':
          await leaveClan(chatId, user);
          break;
        case 'cancel_leave_clan':
          await showMyClan(chatId, user);
          break;
        case 'claim_clan_bonus':
          await handleClanBonusClaim(user.telegramId, chatId);
          break;
        case 'back_to_clan':
          await showClanMenu(chatId, user);
          break;
        case 'add_to_treasury':
          await handleAddToTreasury(chatId, user);
          break;
        case 'search_clans':
          await startClanSearch(chatId, user);
          break;
        case 'clan_stats':
          await showClanStats(chatId, user);
          break;

        case 'clan_shop':
          await showClanShop(chatId, user);
          break;
        case 'clan_stats_treasury':
          await showClanStatsByTreasury(chatId, user);
          break;
        case 'clan_stats_army':
          await showClanStatsByArmy(chatId, user);
          break;
        case 'clan_shop':
          await showClanShop(chatId, user);
          break;
        case 'buy_army_hamsters':
          await startBuyArmyHamsters(chatId, user);
          break;
        default:
          // Handle account switching
          if (data.startsWith('switch_to_')) {
            const accountId = data.replace('switch_to_', '');
            await switchToAccount(chatId, telegramId, accountId);
          }
          // Handle task subscription
          else if (data.startsWith('subscribe_')) {
            const taskId = data.replace('subscribe_', '');
            await subscribeToTask(chatId, user, taskId);
          }
          // Handle role permission toggle
          else if (data.startsWith('toggle_perm_')) {
            const [, , roleId, permission] = data.split('_');
            await toggleRolePermission(callbackQuery, Number(chatId), telegramId, roleId, permission);
          }
          // Handle role save
          else if (data.startsWith('save_role_')) {
            const roleId = data.replace('save_role_', '');
            await saveRoleConfiguration(callbackQuery, Number(chatId), telegramId, roleId);
          }
          // Handle subscription check
          else if (data.startsWith('check_')) {
            const taskId = data.replace('check_', '');
            await checkSubscription(chatId, user, taskId);
          }
          // Handle post view viewing
          else if (data.startsWith('view_post_')) {
            const taskId = data.replace('view_post_', '');
            await viewPost(chatId, user, taskId);
          }
          // Handle next post
          else if (data.startsWith('next_post_')) {
            const taskId = data.replace('next_post_', '');
            await showEarnPostViews(chatId, user); // Redirect to showEarnPostViews to get the next task
          }
          // Handle task deletion
          else if (data.startsWith('delete_task_')) {
            const taskId = data.replace('delete_task_', '');
            await deleteUserTask(chatId, user, taskId);
          }
          // Handle task deletion confirmation
          else if (data.startsWith('confirm_delete_task_')) {
            const taskId = data.replace('confirm_delete_task_', '');
            await confirmDeleteTask(chatId, user, taskId);
          }
          // Handle task deletion cancellation
          else if (data.startsWith('cancel_delete_task_')) {
            await showMyTasks(chatId, user);
          }
          // Handle donate star options
          else if (data.startsWith('donate_')) {
            await handleDonateStars(chatId, data);
          }

          // Handle reaction proof upload
          else if (data.startsWith('upload_reaction_proof_')) {
            const taskId = data.replace('upload_reaction_proof_', '');
            await uploadReactionProof(chatId, user, taskId);
          }
          // Handle reaction proof review by task owner
          else if (data.startsWith('approve_proof_')) {
            const proofId = data.replace('approve_proof_', '');
            await reviewReactionProof(chatId, user, proofId, 'approved');
          }
          else if (data.startsWith('reject_proof_')) {
            const proofId = data.replace('reject_proof_', '');
            await reviewReactionProof(chatId, user, proofId, 'rejected');
          }
          // Handle appeals
          else if (data.startsWith('appeal_proof_')) {
            const proofId = data.replace('appeal_proof_', '');
            await submitAppeal(chatId, user, proofId);
          }
          // Handle admin appeal review
          else if (data.startsWith('admin_approve_appeal_')) {
            const proofId = data.replace('admin_approve_appeal_', '');
            await adminApproveAppeal(chatId, proofId);
          }
          else if (data.startsWith('admin_reject_appeal_')) {
            const proofId = data.replace('admin_reject_appeal_', '');
            await adminRejectAppeal(chatId, proofId);
          }
          // Handle viewing reaction photo
          else if (data.startsWith('view_reaction_photo_')) {
            const taskId = data.replace('view_reaction_photo_', '');
            await viewReactionPhoto(chatId, user, taskId);
          }
          // Handle clan join requests
          else if (data.startsWith('request_join_')) {
            const clanId = data.replace('request_join_', '');
            await requestJoinClan(chatId, user, clanId);
          }
          // Handle clan join request responses
          else if (data.startsWith('accept_join_req_')) {
            const requestId = data.replace('accept_join_req_', '');
            await acceptClanJoinRequest(chatId, user, requestId);
          }
          else if (data.startsWith('reject_join_req_')) {
            const requestId = data.replace('reject_join_req_', '');
            await rejectClanJoinRequest(chatId, user, requestId);
          }
          // Handle clan management
          else if (data.startsWith('clan_requests_')) {
            const clanId = data.replace('clan_requests_', '');
            await showClanRequests(chatId, user, clanId);
          }
          else if (data.startsWith('set_deputy_')) {
            const clanId = data.replace('set_deputy_', '');
            await startSetDeputy(chatId, user, clanId);
          }
          else if (data.startsWith('remove_deputy_')) {
            const clanId = data.replace('remove_deputy_', '');
            await removeClanDeputy(chatId, user, clanId);
          }
          else if (data.startsWith('confirm_deputy_')) {
            const params = data.split('_');
            if (params.length === 3) {
              const deputyIdSuffix = params[2];
              // Need to find the full user ID from the suffix if it's stored that way
              // For now, assuming direct ID or requires lookup
              await bot.sendMessage(chatId, 'Функция подтверждения назначения заместителя в разработке.');
            }
          }
          else if (data.startsWith('remove_member_')) {
            const clanId = data.replace('remove_member_', '');
            await startRemoveMember(chatId, user, clanId);
          }
          else if (data.startsWith('crm_')) { // Callback data for confirmRemoveMember
            const parts = data.split('_');
            if (parts.length === 3) {
              const memberIdSuffix = parts[1];
              const clanIdSuffix = parts[2];

              // Найти полные ID по суффиксам
              const allUsers = await storage.getBotUsers();
              const memberUser = allUsers.find((u: any) => u.id.endsWith(memberIdSuffix));

              const allClans = await storage.getAllClans();
              const clan = allClans.find(c => c.id.endsWith(clanIdSuffix));

              if (memberUser && clan) {
                await confirmRemoveMember(chatId, user, memberUser.id, clan.id);
              } else {
                await bot.sendMessage(chatId, 'Ошибка: участник или клан не найдены.');
              }
            }
          }


          break;
      }
    } catch (error: any) {
      log(`Error handling callback query: ${error}`);
      await notifyAdminError('Ошибка при обработке callback query', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  log('Telegram bot setup complete');
}

async function showRegistrationChoice(chatId: number) {
  const telegramId = chatId.toString();
  const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
  const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;

  let welcomeText = `Добро пожаловать в наш бот!

Выберите действие:`;

  if (registeredCount >= 3) {
    welcomeText += `\n\n⚠️ У вас уже есть максимальное количество аккаунтов (3)`;
  }

  const buttons = [];

  if (registeredCount < 3) {
    buttons.push([{ text: 'Создать аккаунт', callback_data: 'register_new' }]);
  }

  buttons.push([{ text: 'Войти в аккаунт', callback_data: 'login_account' }]);

  const keyboard = {
    inline_keyboard: buttons
  };

  await bot.sendMessage(chatId, welcomeText, { reply_markup: keyboard });
}

async function startNewRegistration(chatId: number) {
  const welcomeText = `Создание нового аккаунта

Пожалуйста, введите желаемый никнейм:
• Минимум 3 символа
• Максимум 20 символов
• Русские/английские буквы, цифры и _`;

  await bot.sendMessage(chatId, welcomeText);
}

async function handleNicknameInput(chatId: number, user: BotUser, nickname: string) {
  // Validate nickname
  if (nickname.length < 3) {
    await bot.sendMessage(chatId, 'Никнейм должен содержать минимум 3 символа. Попробуйте еще раз:');
    return;
  }

  if (nickname.length > 20) {
    await bot.sendMessage(chatId, 'Никнейм не должен превышать 20 символов. Попробуйте еще раз:');
    return;
  }

  // Updated regex to support Russian and English letters, numbers, and underscore
  if (!/^[a-zA-Zа-яА-Я0-9_]+$/.test(nickname)) {
    await bot.sendMessage(chatId, 'Никнейм может содержать только русские, латинские буквы, цифры и знак подчеркивания. Попробуйте еще раз:');
    return;
  }

  // Check if nickname is unique
  const existingUser = await storage.getBotUserByNickname(nickname);
  if (existingUser) {
    await bot.sendMessage(chatId, 'Этот никнейм уже занят. Выберите другой:');
    return;
  }

  // Update user with nickname and move to password step
  await storage.updateBotUser(user.id, {
    nickname,
    registrationStep: 'awaiting_password'
  });

  await bot.sendMessage(chatId, `Никнейм "${nickname}" принят!

Теперь создайте пароль для вашего аккаунта.
Пароль должен содержать минимум 6 символов:`);
}

async function handlePasswordInput(chatId: number, user: BotUser, password: string) {
  // Validate password
  if (password.length < 6) {
    await bot.sendMessage(chatId, 'Пароль должен содержать минимум 6 символов. Попробуйте еще раз:');
    return;
  }

  if (password.length > 50) {
    await bot.sendMessage(chatId, 'Пароль не должен превышать 50 символов. Попробуйте еще раз:');
    return;
  }

  // Complete registration immediately after password
  await storage.updateBotUser(user.id, {
    password: password,
    registrationStep: 'none',
    isRegistered: true
  });

  // Notify admin about new registration
  await notifyAdminUserRegistered(user.nickname, user.telegramId, user.referredBy);

  await bot.sendMessage(chatId, `🎉 Регистрация завершена!

Добро пожаловать в наш бот!

Ваши данные:
• Никнейм: ${user.nickname}
• Пароль: установлен

Теперь вы можете пользоваться всеми функциями бота!`);

  // Show main menu
  setTimeout(() => showMainMenu(chatId, user.nickname), 2000);
}

async function handlePasswordConfirmation(chatId: number, user: BotUser, confirmation: string) {
  if (confirmation.toLowerCase() === 'да' || confirmation.toLowerCase() === 'yes') {
    // Complete registration immediately after password confirmation
    await storage.updateBotUser(user.id, {
      registrationStep: 'none',
      isRegistered: true
    });

    // Notify admin about new registration
    await notifyAdminUserRegistered(user.nickname, user.telegramId, user.referredBy);

    await bot.sendMessage(chatId, `🎉 Регистрация завершена!

Добро пожаловать в наш бот!

Ваши данные:
• Никнейм: ${user.nickname}
• Пароль: подтвержден

Теперь вы можете пользоваться всеми функциями бота!`);

    // Show main menu
    setTimeout(() => showMainMenu(chatId, user.nickname), 2000);
  } else {
    // Reject password, ask for new one
    await storage.updateBotUser(user.id, {
      password: null,
      registrationStep: 'awaiting_password'
    });

    await bot.sendMessage(chatId, `Пароль отклонен.

Введите новый пароль для вашего аккаунта.
Пароль должен содержать минимум 6 символов:`);
  }
}

async function showMainMenu(chatId: number, nickname: string) {
  const menuText = `Добро пожаловать, ${nickname}!`;

  const keyboard = {
    keyboard: [
      [{ text: 'Клан' }],
      [{ text: 'Зарабатывать' }, { text: 'Рекламировать' }],
      [{ text: 'Профиль' }]
    ],
    resize_keyboard: true,
    one_time_keyboard: false
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function showProfile(chatId: number, user: BotUser) {
  const hamsters = user.hamsters || '0';

  // Check if bonus is available
  const bonusStatus = await getBonusStatus(user.telegramId);

  let profileText = `👤 Профиль\n\n`;
  profileText += `Никнейм: ${user.nickname}\n`;
  profileText += `ID: ${user.telegramId}\n`;
  profileText += `🐹 Хамяфки: ${user.hamsters || '0'}\n`;

  // Show army hamsters if user is in a clan
  const userClan = await storage.getUserClan(user.id);
  if (userClan) {
    profileText += `⚔️ Армия хамяков: ${userClan.armyHamsters || '0'}\n`;
  }
  profileText += `\n`;

  // Check referral code
  if (user.referralCode) {
    profileText += `🔗 Ваша реферальная ссылка:\n`;
    profileText += `https://t.me/${process.env.BOT_USERNAME}?start=${user.referralCode}\n\n`;
  }

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Дополнительно', callback_data: 'additional_menu' }],
      [{ text: bonusStatus.available ? '🎁 Бонус (2500)' : `🎁 Бонус (${bonusStatus.timeLeft})`, callback_data: 'claim_bonus' }],
      [{ text: '⭐ Донат', callback_data: 'donate_menu' }]
    ]
  };

  await bot.sendMessage(chatId, profileText, { reply_markup: keyboard });
}

async function showAdditionalMenu(chatId: number) {
  const telegramId = chatId.toString();
  const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
  const registeredCount = userAccounts.filter(acc => acc.isRegistered).length;

  const menuText = `Дополнительные настройки

Выберите что хотите изменить:`;

  const buttons = [
    [{ text: 'Изменить никнейм', callback_data: 'change_nickname' }],
    [{ text: 'Изменить пароль', callback_data: 'change_password' }],
    [{ text: 'Реф ссылка', callback_data: 'referral_link' }],
    [{ text: 'Команды', callback_data: 'show_commands' }],
    [{ text: 'Поддержка', url: 'https://t.me/cat10010' }]
  ];

  // Add create account button if user has less than 3 accounts
  if (registeredCount < 3) {
    buttons.push([{ text: 'Создать аккаунт', callback_data: 'create_account' }]);
  }

  buttons.push(
    [{ text: 'Удалить аккаунт', callback_data: 'delete_account' }],
    [{ text: 'Назад к профилю', callback_data: 'back_to_profile' }]
  );

  const keyboard = {
    inline_keyboard: buttons
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function startNicknameChange(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'changing_nickname'
  });

  await bot.sendMessage(chatId, `Текущий никнейм: ${user.nickname}

Введите новый никнейм:
• Минимум 3 символа
• Максимум 20 символов
• Русские/английские буквы, цифры и _`);
}

async function handleNicknameChange(chatId: number, user: BotUser, newNickname: string) {
  // Validate nickname (same validation as registration)
  if (newNickname.length < 3) {
    await bot.sendMessage(chatId, 'Никнейм должен содержать минимум 3 символа. Попробуйте еще раз:');
    return;
  }

  if (newNickname.length > 20) {
    await bot.sendMessage(chatId, 'Никнейм не должен превышать 20 символов. Попробуйте еще раз:');
    return;
  }

  if (!/^[a-zA-Zа-яА-Я0-9_]+$/.test(newNickname)) {
    await bot.sendMessage(chatId, 'Никнейм может содержать только русские, латинские буквы, цифры и знак подчеркивания. Попробуйте еще раз:');
    return;
  }

  // Check if nickname is unique (excluding current user)
  const existingUser = await storage.getBotUserByNickname(newNickname);
  if (existingUser && existingUser.id !== user.id) {
    await bot.sendMessage(chatId, 'Этот никнейм уже занят. Выберите другой:');
    return;
  }

  // Update nickname
  await storage.updateBotUser(user.id, {
    nickname: newNickname,
    registrationStep: 'none'
  });

  // Notify admin about nickname change
  await notifyAdminNicknameChange(user, newNickname);

  await bot.sendMessage(chatId, `Никнейм успешно изменен!

Старый: ${user.nickname}
Новый: ${newNickname}`);

  // Show updated profile
  setTimeout(() => showProfile(chatId, { ...user, nickname: newNickname }), 1000);
}

async function startPasswordChange(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'changing_password'
  });

  await bot.sendMessage(chatId, `Изменение пароля

Введите новый пароль:
• Минимум 6 символов
• Максимум 50 символов`);
}

async function handlePasswordChange(chatId: number, user: BotUser, newPassword: string) {
  // Validate password
  if (newPassword.length < 6) {
    await bot.sendMessage(chatId, 'Пароль должен содержать минимум 6 символов. Попробуйте еще раз:');
    return;
  }

  if (newPassword.length > 50) {
    await bot.sendMessage(chatId, 'Пароль не должен превышать 50 символов. Попробуйте еще раз:');
    return;
  }

  // Update password
  await storage.updateBotUser(user.id, {
    password: newPassword,
    registrationStep: 'none'
  });

  await bot.sendMessage(chatId, `Пароль успешно изменен!

Новый пароль сохранен в системе.`);

  // Show profile
  setTimeout(() => showProfile(chatId, user), 1000);
}

async function requestContact(chatId: number) {
  const requestText = `Поделиться контактом

Чтобы поделиться вашим номером телефона, нажмите кнопку ниже:`;

  const keyboard = {
    keyboard: [
      [{ text: 'Поделиться контактом', request_contact: true }]
    ],
    one_time_keyboard: true,
    resize_keyboard: true
  };

  await bot.sendMessage(chatId, requestText, { reply_markup: keyboard });
}

// Contact sharing removed from registration process

// Delete account functions
async function confirmDeleteAccount(chatId: number, user: BotUser) {
  const confirmText = `Удаление аккаунта

Вы уверены, что хотите удалить свой аккаунт?
Все данные будут безвозвратно утеряны.

Никнейм: ${user.nickname}
ID: ${user.telegramId}`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: 'Да, удалить', callback_data: 'confirm_delete' },
        { text: 'Отменить', callback_data: 'cancel_delete' }
      ]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function deleteAccount(chatId: number, user: BotUser) {
  try {
    // Delete user from storage
    const deleted = await storage.deleteBotUser(user.id);

    if (deleted) {
      // Notify admin about account deletion
      await notifyAdminAccountDeletion(user);

      await bot.sendMessage(chatId, `Аккаунт успешно удален.

Никнейм "${user.nickname}" освобожден.
Для создания нового аккаунта используйте /start`);
    } else {
      await bot.sendMessage(chatId, 'Произошла ошибка при удалении аккаунта.');
    }
  } catch (error: any) {
    log(`Error deleting account: ${error}`);
    await notifyAdminError('Ошибка при удалении аккаунта', error.toString(), user.telegramId);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении аккаунта.');
  }
}

// Login functions
async function startLogin(chatId: number) {
  const loginText = `Вход в аккаунт

Введите ваш никнейм:`;

  // Update user step
  const telegramId = chatId.toString();
  const user = await storage.getBotUserByTelegramId(telegramId);
  if (user) {
    await storage.updateBotUser(user.id, { registrationStep: 'login_nickname' });
  }

  await bot.sendMessage(chatId, loginText);
}

async function handleLoginNickname(chatId: number, user: BotUser, nickname: string) {
  // Find user by nickname
  const targetUser = await storage.getBotUserByNickname(nickname);

  if (!targetUser) {
    await bot.sendMessage(chatId, 'Пользователь с таким никнеймом не найден. Попробуйте еще раз:');
    return;
  }

  if (!targetUser.isRegistered || !targetUser.password) {
    await bot.sendMessage(chatId, 'Этот аккаунт не завершил регистрацию. Попробуйте другой никнейм:');
    return;
  }

  // Store target user ID temporarily
  await storage.updateBotUser(user.id, {
    registrationStep: 'login_password',
    // Store target user ID in a temporary field (we'll add this to schema if needed)
    password: targetUser.id // temporary storage
  });

  await bot.sendMessage(chatId, `Никнейм найден: ${nickname}

Введите пароль:`);
}

async function handleLoginPassword(chatId: number, user: BotUser, password: string) {
  try {
    // Get target user ID from temporary storage
    const targetUserId = user.password; // temporary storage
    const targetUser = await storage.getBotUser(targetUserId || '');

    if (!targetUser || targetUser.password !== password) {
      await bot.sendMessage(chatId, 'Неверный пароль. Попробуйте еще раз:');
      return;
    }

    // Reset current user registration step
    await storage.updateBotUser(user.id, {
      registrationStep: 'none'
    });

    await bot.sendMessage(chatId, `Успешный вход в аккаунт!

Добро пожаловать, ${targetUser.nickname}!`);

    // Show main menu
    setTimeout(() => showMainMenu(chatId, targetUser.nickname), 1000);
  } catch (error) {
    log(`Error during login: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при входе в аккаунт.');
  }
}

// Account switching functions
async function showAccountSwitcher(chatId: number, telegramId: string) {
  try {
    const userAccounts = await storage.getBotUsersByTelegramId(telegramId);
    const registeredAccounts = userAccounts.filter(acc => acc.isRegistered);

    if (registeredAccounts.length <= 1) {
      await bot.sendMessage(chatId, 'У вас только один зарегистрированный аккаунт. Создайте дополнительные аккаунты для переключения.');
      return;
    }

    const switchText = `Переключение аккаунта

Выберите аккаунт для входа:`;

    const keyboard = {
      inline_keyboard: [
        ...registeredAccounts.map(account => [
          { text: `${account.nickname}`, callback_data: `switch_to_${account.id}` }
        ]),
        [{ text: 'Назад', callback_data: 'additional_menu' }]
      ]
    };

    await bot.sendMessage(chatId, switchText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing account switcher: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении списка аккаунтов.');
  }
}

async function switchToAccount(chatId: number, telegramId: string, accountId: string) {
  try {
    const targetAccount = await storage.getBotUser(accountId);

    if (!targetAccount || targetAccount.telegramId !== telegramId || !targetAccount.isRegistered) {
      await bot.sendMessage(chatId, 'Аккаунт не найден или недоступен для переключения.');
      return;
    }

    await bot.sendMessage(chatId, `Переключение на аккаунт "${targetAccount.nickname}"!`);

    // Show main menu for switched account
    setTimeout(() => showMainMenu(chatId, targetAccount.nickname), 1000);
  } catch (error) {
    log(`Error switching accounts: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при переключении аккаунта.');
  }
}

async function handleDonateStars(chatId: number, callbackData: string) {
  let starsAmount = '';
  let hamsters = '';

  if (callbackData === 'donate_15_stars') {
    starsAmount = '15';
    hamsters = '60,000';
  } else if (callbackData === 'donate_25_stars') {
    starsAmount = '25';
    hamsters = '120,000';
  } else if (callbackData === 'donate_50_stars') {
    starsAmount = '50';
    hamsters = '180,000';
  }

  const donateInstructions = `⭐ Пожертвование ${starsAmount} звёзд

Вы выбрали: ${starsAmount} ⭐ = ${hamsters} хамяфков

📋 Инструкция по оплате:

1. Перейдите в личные сообщения с @cat10010
2. Отправьте ${starsAmount} звёзд администратору
3. Обязательно напишите ваш никнейм в боте
4. Дождитесь подтверждения и получения хамяфков

⚠️ ВАЖНО:
• Указывайте точный никнейм из профиля бота
• Не забудьте написать администратору после отправки звёзд
• Хамяфки будут зачислены после проверки платежа

💫 Спасибо за поддержку проекта!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '💬 Написать @cat10010', url: 'https://t.me/cat10010' }],
      [{ text: '↩️ Назад к вариантам', callback_data: 'donate_menu' }],
      [{ text: '🏠 В профиль', callback_data: 'back_to_profile' }]
    ]
  };

  await bot.sendMessage(chatId, donateInstructions, { reply_markup: keyboard });
}

async function showDonateMenu(chatId: number) {
  const donateText = `⭐ Пожертвования звёздами ⭐

Поддержите проект и получите хамяфки!

Выберите сумму пожертвования:

15 ⭐ = 60,000 хамяфков
25 ⭐ = 120,000 хамяфков
50 ⭐ = 180,000 хамяфков

💫 Как донатить:
1. Выберите нужную сумму ниже
2. Отправьте звёзды администратору @cat10010
3. Администратор выдаст вам хамяфки

⚠️ Важно: После отправки звёзд напишите администратору ваш никнейм в боте для получения хамяфков!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '15 ⭐ (60k хамяфков)', callback_data: 'donate_15_stars' }],
      [{ text: '25 ⭐ (120k хамяфков)', callback_data: 'donate_25_stars' }],
      [{ text: '50 ⭐ (180k хамяфков)', callback_data: 'donate_50_stars' }],
      [{ text: '💬 Связаться с @cat10010', url: 'https://t.me/cat10010' }],
      [{ text: '↩️ Назад к профилю', callback_data: 'back_to_profile' }]
    ]
  };

  await bot.sendMessage(chatId, donateText, { reply_markup: keyboard });
}

async function showReferralLink(chatId: number, user: BotUser) {
  try {
    let referralCode = user.referralCode;

    // Generate referral code if user doesn't have one
    if (!referralCode) {
      referralCode = await storage.generateReferralCode(user.id);
      if (!referralCode) {
        await bot.sendMessage(chatId, 'Произошла ошибка при создании реферальной ссылки.');
        return;
      }
    }

    const botUsername = (await bot.getMe()).username;
    const referralLink = `https://t.me/${botUsername}?start=${referralCode}`;

    const referralText = `Ваша реферальная ссылка

Приглашайте друзей и получайте 15000 хамяфков за каждого зарегистрированного пользователя!

Ваша ссылка:
${referralLink}`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к дополнительным настройкам', callback_data: 'additional_menu' }]
      ]
    };

    await bot.sendMessage(chatId, referralText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing referral link: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении реферальной ссылки.');
  }
}

// Helper functions for contact handling
async function saveContactToFile(user: BotUser, contact: any) {
  try {
    const contactsDir = join(process.cwd(), 'data');
    const contactsFile = join(contactsDir, 'contacts.json');

    // Ensure directory exists
    await fs.mkdir(contactsDir, { recursive: true });

    // Read existing contacts
    let contacts = [];
    try {
      const data = await fs.readFile(contactsFile, 'utf-8');
      contacts = JSON.parse(data);
    } catch (error) {
      // File doesn't exist, start with empty array
    }

    // Add new contact
    const contactData = {
      userId: user.id,
      telegramId: user.telegramId,
      nickname: user.nickname,
      phoneNumber: contact.phone_number,
      firstName: contact.first_name,
      lastName: contact.last_name || '',
      username: user.username,
      registrationDate: new Date().toISOString()
    };

    contacts.push(contactData);

    // Save contacts
    await fs.writeFile(contactsFile, JSON.stringify(contacts, null, 2), 'utf-8');
    log(`Contact saved for user ${user.nickname}: ${contact.phone_number}`);
  } catch (error) {
    log(`Error saving contact to file: ${error}`);
  }
}

async function notifyAdmin(user: BotUser, contact: any) {
  try {
    const adminMessage = `Новая регистрация в боте!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Номер телефона: ${contact.phone_number}
Имя: ${contact.first_name} ${contact.last_name || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new user: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin notification: ${error}`);
  }
}

async function notifyAdminNewUser(user: BotUser) {
  try {
    const adminMessage = `Новая регистрация в боте!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new user: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin new user notification: ${error}`);
  }
}

async function notifyAdminAccountDeletion(user: BotUser) {
  try {
    const adminMessage = `Удаление аккаунта!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Номер телефона: ${user.phoneNumber || 'Не указан'}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата удаления: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for account deletion: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin account deletion notification: ${error}`);
  }
}

async function notifyAdminNicknameChange(user: BotUser, newNickname: string) {
  try {
    const adminMessage = `Изменение никнейма!

Telegram ID: ${user.telegramId}
Старый никнейм: ${user.nickname}
Новый никнейм: ${newNickname}
Имя: ${user.firstName} ${user.lastName || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for nickname change: ${user.nickname} -> ${newNickname}`);
  } catch (error) {
    log(`Error sending admin nickname change notification: ${error}`);
  }
}

async function notifyAdminContactChange(user: BotUser, contact: any) {
  try {
    const adminMessage = `Изменение контакта!

Никнейм: ${user.nickname}
Telegram ID: ${user.telegramId}
Старый номер: ${user.phoneNumber || 'Не указан'}
Новый номер: ${contact.phone_number}
Имя в контакте: ${contact.first_name} ${contact.last_name || ''}
Username: ${user.username ? '@' + user.username : 'Не указан'}
Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for contact change: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin contact change notification: ${error}`);
  }
}

async function notifyAdminError(operation: string, errorMessage: string, telegramId: string = 'Неизвестен') {
  try {
    const adminMessage = `Ошибка в боте!

Операция: ${operation}
Telegram ID: ${telegramId}
Ошибка: ${errorMessage}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin error notification sent: ${operation}`);
  } catch (error) {
    log(`Error sending admin error notification: ${error}`);
  }
}

// Функция для отправки обычных уведомлений администратору о событиях
async function notifyAllAdmins(message: string, keyboard?: any) {
  try {
    const options = keyboard ? { reply_markup: keyboard } : {};
    await bot.sendMessage(ADMIN_ID, message, options);
    log(`Admin notification sent: ${message.substring(0, 50)}...`);
  } catch (error) {
    log(`Error sending admin notification: ${error}`);
  }
}

async function notifyAdminReferralBonus(referrer: BotUser, newUser: BotUser) {
  try {
    const adminMessage = `Реферальный бонус выдан!

Пригласивший: ${referrer.nickname} (${referrer.telegramId})
Новый пользователь: ${newUser.nickname} (${newUser.telegramId})
Бонус: 15000 хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin referral bonus notification sent: ${referrer.nickname} -> ${newUser.nickname}`);
  } catch (error) {
    log(`Error sending admin referral bonus notification: ${error}`);
  }
}

// Earn menu functions
async function showEarnMenu(chatId: number, user: BotUser) {
  const earnText = `Заработок хамяфков

Выберите тип заданий:

Каналы - подписывайтесь на каналы и получайте хамяфки
Чаты - присоединяйтесь к чатам и зарабатывайте
Просмотр постов - просматривайте посты за 100-500 хамяфков
Реакции - ставьте реакции на посты за 600-1500 хамяфков`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Каналы', callback_data: 'earn_channels' }],
      [{ text: 'Чаты', callback_data: 'earn_chats' }],
      [{ text: 'Просмотр постов', callback_data: 'earn_post_views' }],
      [{ text: 'Реакции', callback_data: 'earn_reactions' }],
      [{ text: 'Назад', callback_data: 'back_to_main' }]
    ]
  };

  await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
}

async function showEarnChannels(chatId: number, user: BotUser) {
  try {
    const allTasks = await storage.getActiveAdTasks();

    // Filter channels created by other users
    const channelTasks = allTasks.filter(task =>
      task.creatorId !== user.id && task.type === 'channel'
    );

    if (channelTasks.length === 0) {
      await bot.sendMessage(chatId, `Каналы для подписки

Пока нет доступных каналов для заработка.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    // Filter out completed tasks
    const userSubscriptions = await storage.getUserAdSubscriptions(user.id);
    const completedTaskIds = userSubscriptions
      .filter(sub => sub.rewardClaimed)
      .map(sub => sub.taskId);

    const availableChannels = channelTasks.filter(task => !completedTaskIds.includes(task.id));

    if (availableChannels.length === 0) {
      await bot.sendMessage(chatId, `Каналы для подписки

Вы уже выполнили все доступные задания по каналам!
Заходите позже за новыми заданиями.`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Каналы для подписки

Доступные каналы:

`;

    const buttons = [];

    for (const task of availableChannels.slice(0, 10)) {
      const remainingSubscribers = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
      if (remainingSubscribers <= 0) continue;

      earnText += `${task.title}\n`;
      earnText += `Ссылка: ${task.link}\n`;
      earnText += `Награда: ${task.rewardPerSubscriber} хамяфков\n`;
      earnText += `Осталось мест: ${remainingSubscribers}\n\n`;

      // Fix URL format for button
      let taskUrl = task.link;
      if (taskUrl.startsWith('@')) {
        taskUrl = `https://t.me/${taskUrl.substring(1)}`;
      } else if (!taskUrl.startsWith('http')) {
        taskUrl = `https://t.me/${taskUrl}`;
      }

      buttons.push([
        { text: `+${task.rewardPerSubscriber}`, url: taskUrl },
        { text: 'Проверить', callback_data: `check_${task.id}` }
      ]);
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn channels: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке каналов.');
  }
}

async function showEarnPostViews(chatId: number, user: BotUser) {
  const availableTasks = await storage.getActiveAdTasks();
  const availablePostViews = availableTasks.filter(task =>
    task.type === 'post_view' &&
    task.creatorId !== user.id &&
    parseInt(task.remainingAmount || '0') > 0
  );

  let earnText = `Просмотр постов\n\nДоступные задания:\n\n`;

  if (availablePostViews.length === 0) {
    earnText += `Пока нет доступных заданий на просмотр постов.\n\nПроверьте позже!`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]
      ]
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
    return;
  }

  const buttons = [];

  for (const task of availablePostViews.slice(0, 10)) {
    const remainingViews = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
    if (remainingViews <= 0) continue;

    earnText += `${task.title}\n`;
    earnText += `Награда: ${task.rewardPerSubscriber} хамяфек\n`;
    earnText += `Осталось мест: ${remainingViews}\n\n`;

    buttons.push([
      { text: `+${task.rewardPerSubscriber}`, callback_data: `view_post_${task.id}` },
      { text: 'Следующий', callback_data: `next_post_${task.id}` }
    ]);
  }

  buttons.push([{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]);

  const keyboard = { inline_keyboard: buttons };

  await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
}

async function showEarnChats(chatId: number, user: BotUser) {
  try {
    const allTasks = await storage.getActiveAdTasks();

    // Filter chats created by other users
    const chatTasks = allTasks.filter(task =>
      task.creatorId !== user.id && task.type === 'chat'
    );

    if (chatTasks.length === 0) {
      await bot.sendMessage(chatId, `Чаты для вступления

Пока нет доступных чатов для заработка.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    // Filter out completed tasks
    const userSubscriptions = await storage.getUserAdSubscriptions(user.id);
    const completedTaskIds = userSubscriptions
      .filter(sub => sub.rewardClaimed)
      .map(sub => sub.taskId);

    const availableChats = chatTasks.filter(task => !completedTaskIds.includes(task.id));

    if (availableChats.length === 0) {
      await bot.sendMessage(chatId, `Чаты для вступления

Вы уже выполнили все доступные задания по чатам!
Заходите позже за новыми заданиями.`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Чаты для вступления

Доступные чаты:

`;

    const buttons = [];

    for (const task of availableChats.slice(0, 10)) {
      const remainingSubscribers = parseInt(task.subscribersNeeded || '0') - parseInt(task.subscribersGot || '0');
      if (remainingSubscribers <= 0) continue;

      earnText += `${task.title}\n`;
      earnText += `Ссылка: ${task.link}\n`;
      earnText += `Награда: ${task.rewardPerSubscriber} хамяфков\n`;
      earnText += `Осталось мест: ${remainingSubscribers}\n\n`;

      // Fix URL format for button
      let taskUrl = task.link;
      if (taskUrl.startsWith('@')) {
        taskUrl = `https://t.me/${taskUrl.substring(1)}`;
      } else if (!taskUrl.startsWith('http')) {
        taskUrl = `https://t.me/${taskUrl}`;
      }

      buttons.push([
        { text: `+${task.rewardPerSubscriber}`, url: taskUrl },
        { text: 'Проверить', callback_data: `check_${task.id}` }
      ]);
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn chats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке чатов.');
  }
}

async function subscribeToTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive || parseInt(task.remainingAmount || '0') < 600) {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    // Check if user already subscribed
    const existingSubscription = await storage.getAdSubscription(user.id, taskId);
    if (existingSubscription) {
      if (existingSubscription.rewardClaimed) {
        await bot.sendMessage(chatId, 'Вы уже выполнили это задание!');
        return;
      }

      // Allow re-checking
      await showSubscriptionCheck(chatId, user, task);
      return;
    }

    // Create new subscription record
    await storage.createAdSubscription({
      userId: user.id,
      taskId: taskId,
      subscribed: false,
      rewardClaimed: false,
      subscribedAt: null
    });

    await showSubscriptionInstructions(chatId, user, task);
  } catch (error) {
    log(`Error subscribing to task: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при подписке на задание.');
  }
}

async function showSubscriptionInstructions(chatId: number, user: BotUser, task: AdTask) {
  const typeText = task.type === 'channel' ? 'канал' : 'чат';

  const instructionText = `Подписка на ${typeText}

${task.title}
Награда: ${task.rewardPerSubscriber} хамяфков

Инструкция:
1. Нажмите кнопку ниже для перехода
2. Подпишитесь на ${typeText}
3. Вернитесь сюда и нажмите "Проверить"

⚠️ ВАЖНО: Не отписывайтесь в течение 7 дней после получения награды! Иначе получите штраф 2000 хамяфков!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: `Перейти к ${typeText}`, url: task.link }],
      [{ text: 'Проверить', callback_data: `check_${task.id}` }],
      [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
    ]
  };

  await bot.sendMessage(chatId, instructionText, { reply_markup: keyboard });
}

async function showSubscriptionCheck(chatId: number, user: BotUser, task: AdTask) {
  const typeText = task.type === 'channel' ? 'канал' : 'чат';

  const checkText = `Проверка подписки

Ссылка: ${task.link}

Если вы уже подписались, нажмите "Проверить подписку"`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Проверить подписку', callback_data: `check_${task.id}` }],
      [{ text: 'Назад к заработку', callback_data: 'back_to_earn' }]
    ]
  };

  await bot.sendMessage(chatId, checkText, { reply_markup: keyboard });
}

async function viewPost(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive || task.type !== 'post_view') {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    // Check if user already viewed this post
    const existingSubscription = await storage.getAdSubscription(user.id, taskId);
    if (existingSubscription?.rewardClaimed) {
      await bot.sendMessage(chatId, 'Вы уже просмотрели этот пост!');
      return;
    }

    // Check if task still has budget
    const rewardAmount = parseInt(task.rewardPerSubscriber || '100');
    if (parseInt(task.remainingAmount || '0') < rewardAmount) {
      await bot.sendMessage(chatId, 'К сожалению, бюджет этого задания исчерпан.');
      return;
    }

    // Forward or send the post content
    if (task.channelId && task.messageId) {
      try {
        // Try to forward the original message
        await bot.forwardMessage(chatId, task.channelId, parseInt(task.messageId));
      } catch (error) {
        // If forward fails, send the text content
        await bot.sendMessage(chatId, task.postMessage || 'Содержимое поста недоступно');
      }
    } else {
      // Send the saved post message
      await bot.sendMessage(chatId, task.postMessage || 'Содержимое поста недоступно');
    }

    // Wait 2 seconds as requested
    setTimeout(async () => {
      // Reward the user after 2 seconds
      if (!existingSubscription) {
        // Create subscription record
        await storage.createAdSubscription({
          userId: user.id,
          taskId: taskId,
          subscribed: true,
          rewardClaimed: true,
          subscribedAt: new Date().toISOString()
        });
      } else {
        // Update existing subscription
        await storage.updateAdSubscription(existingSubscription.id, {
          subscribed: true,
          rewardClaimed: true,
          subscribedAt: new Date().toISOString()
        });
      }

      // Give reward to user
      await storage.addHamsters(user.id, rewardAmount);

      // Update task statistics
      const newViewsGot = parseInt(task.subscribersGot || '0') + 1;
      const newRemainingAmount = parseInt(task.remainingAmount || '0') - rewardAmount;

      await storage.updateAdTask(taskId, {
        subscribersGot: newViewsGot.toString(),
        remainingAmount: newRemainingAmount.toString(),
        isActive: newRemainingAmount > 0
      });

      // Notify task creator
      const taskCreator = await storage.getBotUser(task.creatorId);
      if (taskCreator) {
        await bot.sendMessage(taskCreator.telegramId,
          `Новый просмотр поста!\n\n` +
          `${task.title}\n` +
          `Просмотров: ${newViewsGot}/${task.subscribersNeeded}\n` +
          `Остаток бюджета: ${newRemainingAmount} хамяфков`
        );
      }

      // Show next post automatically after 2 seconds
      setTimeout(() => {
        showEarnPostViews(chatId, user);
      }, 1000);

    }, 2000); // 2 second delay as requested

  } catch (error) {
    log(`Error viewing post: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при просмотре поста.');
  }
}

async function showNextPost(chatId: number, user: BotUser, currentTaskId: string) {
  // Simply show the post views menu again
  await showEarnPostViews(chatId, user);
}

async function checkSubscription(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);
    if (!task || !task.isActive) {
      await bot.sendMessage(chatId, 'Это задание больше не доступно.');
      return;
    }

    let subscription = await storage.getAdSubscription(user.id, taskId);
    if (!subscription) {
      // Create subscription automatically when user checks for the first time
      subscription = await storage.createAdSubscription({
        userId: user.id,
        taskId: taskId,
        subscribed: false,
        rewardClaimed: false,
        subscribedAt: null
      });
    }

    if (subscription.rewardClaimed) {
      await bot.sendMessage(chatId, 'Вы уже получили награду за это задание!');
      return;
    }

    // Check if task still has budget
    const rewardAmount = parseInt(task.rewardPerSubscriber || '600');
    if (parseInt(task.remainingAmount || '0') < rewardAmount) {
      await bot.sendMessage(chatId, 'К сожалению, бюджет этого задания исчерпан.');
      return;
    }

    // Real subscription check via Telegram API
    const subscriptionResult = await checkRealSubscription(user.telegramId, task.link);

    if (subscriptionResult.error) {
      await bot.sendMessage(chatId,
        `⚠️ Ошибка проверки подписки\n\n` +
        `Произошла временная ошибка при проверке подписки. Попробуйте еще раз через несколько минут.`
      );
      return;
    }

    if (subscriptionResult.subscribed) {
      // Update subscription record
      await storage.updateAdSubscription(subscription.id, {
        subscribed: true,
        rewardClaimed: true,
        subscribedAt: new Date().toISOString()
      });

      // Give reward to user
      await storage.addHamsters(user.id, rewardAmount);

      // Update task statistics
      const newSubscribersGot = parseInt(task.subscribersGot || '0') + 1;
      const newRemainingAmount = parseInt(task.remainingAmount || '0') - rewardAmount;

      await storage.updateAdTask(taskId, {
        subscribersGot: newSubscribersGot.toString(),
        remainingAmount: newRemainingAmount.toString(),
        isActive: newRemainingAmount > 0
      });

      // Schedule unsubscribe check in 7 days with 2000 hamsters penalty
      await scheduleUnsubscribeCheck(user.id, taskId, rewardAmount, 2000);

      // Notify task creator
      const taskCreator = await storage.getBotUser(task.creatorId);
      if (taskCreator) {
        await bot.sendMessage(taskCreator.telegramId,
          `Новый подписчик на ваш ${task.type === 'channel' ? 'канал' : 'чат'}!\n\n` +
          `${task.title}\n` +
          `Подписчиков: ${newSubscribersGot}/${task.subscribersNeeded}\n` +
          `Остаток бюджета: ${newRemainingAmount} хамяфков`
        );
      }

      await bot.sendMessage(chatId,
        `Поздравляем!\n\n` +
        `Подписка подтверждена ✅\n` +
        `Вы получили ${rewardAmount} хамяфков!\n\n` +
        `⚠️ ВАЖНО: Если вы отпишетесь в течение 7 дней после получения награды, с вас будет списано 2000 хамяфков в качестве штрафа!\n\n` +
        `Спасибо за участие!`
      );

      // Show earn menu again
      setTimeout(() => showEarnMenu(chatId, user), 2000);
    } else {
      await bot.sendMessage(chatId,
        `❌ Подписка не найдена\n\n` +
        `Пожалуйста, убедитесь что вы:\n` +
        `1. Перешли по ссылке\n` +
        `2. Подписались на ${task.type === 'channel' ? 'канал' : 'чат'}\n` +
        `3. Не отписались после подписки\n\n` +
        `Попробуйте еще раз через несколько минут.`
      );
    }
  } catch (error) {
    log(`Error checking subscription: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при проверке подписки.');
  }
}

// Advertise menu functions
async function showAdvertiseMenu(chatId: number, user: BotUser) {
  const menuText = `Реклама

Выберите тип для рекламы:

Канал/Чат: от 600 до 2000 хамяфек за подписчика
Просмотр постов: от 100 до 500 хамяфек за просмотр
Реакции: от 600 до 1500 хамяфек за реакцию`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Рекламировать канал', callback_data: 'advertise_channel' }],
      [{ text: 'Рекламировать чат', callback_data: 'advertise_chat' }],
      [{ text: 'Просмотр постов', callback_data: 'advertise_post_view' }],
      [{ text: 'Реклама реакций', callback_data: 'advertise_reaction' }],
      [{ text: 'Назад в главное меню', callback_data: 'back_to_main' }]
    ]
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function startPostViewAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_post_view'
  });

  const postText = `Просмотр постов

Отправьте ссылку на ваш канал откуда будет пересылаться пост:

• @channel_name
• https://t.me/channel_name

Пример: @my_channel

ВАЖНО: Не нужны права администратора. Просто отправьте ссылку на канал.`;

  await bot.sendMessage(chatId, postText);
}

async function startChannelAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_ad_channel'
  });

  const channelText = `Реклама канала

ВАЖНО: Добавьте бота в ваш канал и сделайте его администратором, чтобы он мог проверять подписки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`;

  await bot.sendMessage(chatId, channelText);
}

async function startChatAd(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'creating_ad_chat'
  });

  const chatText = `Реклама чата

ВАЖНО: Добавьте бота в ваш чат и сделайте его администратором, чтобы он мог проверять подписки!

Отправьте ссылку на ваш чат в формате:
• @chat_name
• https://t.me/chat_name

Пример: @my_chat`;

  await bot.sendMessage(chatId, chatText);
}

async function startReactionAd(chatId: number, user: BotUser) {
  const reactionText = `Реклама реакций

Выберите тип задания на реакцию:

1. Любая реакция - пользователи ставят любую реакцию на ваше сообщение
2. Реакция на фото - пользователи ставят реакцию на ваше фото

Цена: от 600 до 1500 хамяфков за реакцию`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Любая реакция', callback_data: 'reaction_type_1' }],
      [{ text: 'Реакция на фото', callback_data: 'reaction_type_2' }],
      [{ text: 'Назад', callback_data: 'back_to_advertise' }]
    ]
  };

  await bot.sendMessage(chatId, reactionText, { reply_markup: keyboard });
}

async function handleReactionType(chatId: number, user: BotUser, reactionType: number) {
  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ type: 'reaction', reactionType }),
    registrationStep: reactionType === 1 ? 'creating_reaction_ad' : 'awaiting_reaction_link'
  });

  if (reactionType === 1) {
    // Type 1: Any reaction on message
    const messageText = `Любая реакция на сообщение

Отправьте ссылку на сообщение, на которое нужно поставить реакцию.

Формат ссылки:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123

Эту ссылку получите, нажав "Поделиться" на нужном сообщении в Telegram.`;

    await bot.sendMessage(chatId, messageText);
  } else {
    // Type 2: Reaction on photo - first ask for link where photo will be posted
    const linkText = `Реакция на фото

Сначала отправьте ссылку на пост, где будет размещено ваше фото.

Формат ссылки:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123

Эту ссылку получите, нажав "Поделиться" на нужном сообщении в Telegram.

После этого вы сможете отправить фото.`;

    await bot.sendMessage(chatId, linkText);
  }
}

async function handleReactionAdInput(chatId: number, user: BotUser, input: string) {
  const adInfo = JSON.parse(user.password || '{}');

  // Handle message link for both types of reactions
  if (adInfo.reactionType !== 1 && adInfo.reactionType !== 2) return;

  // Validate message link format
  const linkPattern = /^https:\/\/t\.me\/([^\/]+)\/(\d+)$/;
  const match = input.match(linkPattern);

  if (!match) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку в формате:
https://t.me/channel_name/message_id

Пример:
https://t.me/my_channel/123`);
    return;
  }

  const channelName = match[1];
  const messageId = match[2];

  const nextStep = adInfo.reactionType === 1 ? 'awaiting_reaction_price' : 'awaiting_reaction_photo';

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      messageLink: input,
      channelName: channelName,
      messageId: messageId
    }),
    registrationStep: nextStep
  });

  if (adInfo.reactionType === 1) {
    await bot.sendMessage(chatId, `Ссылка на сообщение принята!

Канал: @${channelName}
Сообщение: ${messageId}

Укажите цену за реакцию (от 600 до 1500 хамяфков):`);
  } else {
    await bot.sendMessage(chatId, `Ссылка на пост принята!

Канал: @${channelName}
Сообщение: ${messageId}

Теперь отправьте фото, на которое пользователи будут ставить реакцию.`);
  }
}

async function handleReactionPhotoInput(chatId: number, user: BotUser, msg: any) {
  if (!msg.photo) {
    await bot.sendMessage(chatId, 'Пожалуйста, отправьте фото.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const photoFileId = msg.photo[msg.photo.length - 1].file_id;

  // Send the photo back for confirmation
  await bot.sendPhoto(chatId, photoFileId, {
    caption: 'Фото получено! Это фото будет использоваться для задания на реакцию.'
  });

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, photoFileId }),
    registrationStep: 'awaiting_reaction_price'
  });

  await bot.sendMessage(chatId, `Фото сохранено!

Теперь укажите цену за реакцию (от 600 до 1500 хамяфков):`);
}


async function handleReactionPriceInput(chatId: number, user: BotUser, priceText: string) {
  const price = parseInt(priceText);

  if (isNaN(price) || price < 600 || price > 1500) {
    await bot.sendMessage(chatId, 'Неверная цена! Укажите цену от 600 до 1500 хамяфков.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, price }),
    registrationStep: 'awaiting_reaction_count'
  });

  await bot.sendMessage(chatId, `Цена за реакцию: ${price} хамяфков.

Сколько реакций вам нужно? (минимум 1):`);
}

async function handleReactionCountInput(chatId: number, user: BotUser, countText: string) {
  const count = parseInt(countText);

  if (isNaN(count) || count < 1) {
    await bot.sendMessage(chatId, 'Неверное количество реакций! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 600;
  const totalCost = count * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalCost > userBalance) {
    await bot.sendMessage(chatId,
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalCost} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalCost - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({ ...adInfo, count, totalCost }),
    registrationStep: 'awaiting_reaction_proof'
  });

  let confirmationMessage = `Подтверждение рекламы реакций\n\n`;
  confirmationMessage += `Тип: ${adInfo.reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}\n`;
  if (adInfo.photoFileId) {
    confirmationMessage += `Фото: [Прикреплено]\n`;
    await bot.sendPhoto(chatId, adInfo.photoFileId, {
      caption: 'Фото для задания'
    });
  }
  confirmationMessage += `Цена за реакцию: ${price} хамяфков\n`;
  confirmationMessage += `Количество реакций: ${count}\n`;
  confirmationMessage += `Общая стоимость: ${totalCost} хамяфков\n\n`;
  confirmationMessage += `Средства (${totalCost} хамяфков) будут списаны с вашего баланса после подтверждения.\n\n`;
  confirmationMessage += `Вам нужно будет предоставить доказательства выполнения задания (скриншот с реакцией).`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать задание', callback_data: 'confirm_reaction_ad' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmationMessage, { reply_markup: keyboard });
}

async function confirmReactionAd(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.reactionType || !adInfo.count || !adInfo.totalCost) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalCost = parseInt(adInfo.totalCost);

    if (totalCost > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalCost);

    // Create the reaction ad task
    const newTask = await storage.createReactionTask({
      creatorId: user.id,
      type: adInfo.reactionType,
      photoFileId: adInfo.photoFileId,
      messageLink: adInfo.messageLink,
      channelName: adInfo.channelName,
      messageId: adInfo.messageId,
      pricePerReaction: adInfo.price.toString(),
      reactionsNeeded: adInfo.count.toString(),
      reactionsGot: '0',
      totalCost: adInfo.totalCost.toString(),
      status: 'active',
      createdAt: new Date().toISOString()
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalCost;

    await bot.sendMessage(chatId,
      `✅ Задание на реакцию создано!\n\n` +
      `Тип: ${adInfo.reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}\n` +
      `Цена за реакцию: ${adInfo.price} хамяфков\n` +
      `Нужно реакций: ${adInfo.count}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание отправлено на проверку. Вы получите уведомление после одобрения.`
    );

    // Notify admin for review
    await notifyAdminReactionTaskForReview(user, newTask, adInfo.reactionType);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming reaction ad: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании задания.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function viewReactionPhoto(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task || !task.photoFileId) {
      await bot.sendMessage(chatId, 'Фото для этого задания не найдено.');
      return;
    }

    const photoText = `📷 Фото для реакции

Поставьте реакцию на это фото и сделайте скриншот!

Награда: ${task.pricePerReaction} хамяфков`;

    const keyboard = {
      inline_keyboard: [
        [{ text: `📸 Отправить скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${taskId}` }],
        [{ text: '↩️ Назад к заданиям', callback_data: 'earn_reactions' }]
      ]
    };

    await bot.sendPhoto(chatId, task.photoFileId, {
      caption: photoText,
      reply_markup: keyboard
    });
  } catch (error) {
    log(`Error in viewReactionPhoto: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке фото.');
  }
}

async function uploadReactionProof(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task) {
      await bot.sendMessage(chatId, 'Задание не найдено.');
      return;
    }

    await storage.updateBotUser(user.id, {
      registrationStep: `awaiting_reaction_proof_${taskId}`
    });

    let proofText = `Отправка доказательства реакции\n\n`;

    if (task.messageLink) {
      proofText += `Ссылка на пост:\n${task.messageLink}\n\n`;
      proofText += `Инструкция:\n`;
      proofText += `1. Перейдите по ссылке выше\n`;
      proofText += `2. Поставьте любую реакцию под постом\n`;
      proofText += `3. Сделайте скриншот с вашей реакцией\n`;
      proofText += `4. Отправьте скриншот сюда как фото\n\n`;
      proofText += `Важно: На скриншоте должна быть видна ваша реакция`;
    } else if (task.photoFileId) {
      proofText += `Поставьте реакцию на фото выше!\n\n`;
      proofText += `Инструкция:\n`;
      proofText += `1. Нажмите на реакцию под фото выше\n`;
      proofText += `2. Выберите любую реакцию\n`;
      proofText += `3. Сделайте скриншот с вашей реакцией\n`;
      proofText += `4. Отправьте скриншот сюда как фото\n\n`;
      proofText += `Важно: На скриншоте должна быть видна ваша реакция`;
    } else {
      proofText += `Отправьте скриншот с вашей реакцией как фото.\n\n`;
    }

    proofText += `\nНаграда: ${task.pricePerReaction} хамяфков`;

    const keyboard = task.messageLink ? {
      inline_keyboard: [
        [{ text: 'Открыть пост для реакции', url: task.messageLink }]
      ]
    } : undefined;

    await bot.sendMessage(chatId, proofText, keyboard ? { reply_markup: keyboard } : undefined);
  } catch (error) {
    log(`Error in uploadReactionProof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
  }
}

async function handleReactionProofInput(chatId: number, user: BotUser, msg: any) {
  const registrationStep = user.registrationStep;
  const taskIdMatch = registrationStep?.match(/^awaiting_reaction_proof_([a-zA-Z0-9-]+)$/);

  if (!taskIdMatch) {
    await bot.sendMessage(chatId, 'Ошибка в шаге регистрации. Попробуйте снова.');
    return;
  }

  const taskId = taskIdMatch[1];

  // Check if message contains photo
  if (!msg.photo || msg.photo.length === 0) {
    await bot.sendMessage(chatId, `Пожалуйста, отправьте скриншот в виде фото!

Инструкция:
1. Сделайте скриншот с вашей реакцией
2. Отправьте его как фото (не как файл)

Попробуйте еще раз.`);
    return;
  }

  const photoFileId = msg.photo[msg.photo.length - 1].file_id;

  try {
    // Check if user already submitted proof for this task
    const existingProof = await storage.getReactionProofByUserAndTask(user.id, taskId);

    if (existingProof && existingProof.status === 'pending') {
      await bot.sendMessage(chatId, 'Вы уже отправили доказательство для этого задания. Ожидайте проверки.');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    const proof = await storage.createReactionProof({
      taskId,
      userId: user.id,
      proofPhotoId: photoFileId,
      status: 'pending',
      createdAt: new Date().toISOString()
    });

    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const task = await storage.getReactionTask(taskId);

    await bot.sendMessage(chatId, `Скриншот получен и отправлен владельцу задания!

Ожидайте проверки. Владелец задания рассмотрит ваше доказательство.

Что дальше:
• Если одобрит - вы получите ${task?.pricePerReaction || 600} хамяфков
• Если отклонит - вы сможете подать апелляцию
• Если нет ответа 24 часа - автоматически получите 2000 хамяфков компенсации

Спасибо за участие!`);

    // Notify task owner for review
    await notifyTaskOwnerForReactionReview(user, taskId, photoFileId, proof.id);

    // Notify admin about new proof
    await notifyAdminReactionProofForReview(user, taskId, photoFileId, proof.id);

    // Schedule auto-compensation after 24 hours
    await scheduleAutoCompensation(proof.id, user.id, 2000);

    log(`Reaction proof submitted: user ${user.nickname}, task ${taskId}, proof ${proof.id}`);

  } catch (error) {
    log(`Error uploading reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отправке скриншота. Попробуйте еще раз.');
  }
}

async function reviewReactionProof(chatId: number, user: BotUser, proofId: string, action: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof || proof.status !== 'pending') {
      await bot.sendMessage(chatId, 'Доказательство не найдено или уже обработано.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: action });

    if (action === 'approved') {
      // Award hamsters to the user who submitted the proof
      const awardedHamsters = parseInt(task.pricePerReaction || '600');
      await storage.addHamsters(proof.userId, awardedHamsters);

      // Increment reactionsGot for the task
      const newReactionsGot = parseInt(task.reactionsGot || '0') + 1;
      await storage.updateReactionTask(proof.taskId, { reactionsGot: newReactionsGot.toString() });

      // Check if task is completed
      if (newReactionsGot >= parseInt(task.reactionsNeeded || '0')) {
        await storage.updateReactionTask(proof.taskId, { status: 'completed' });
      }

      // Notify user
      const proofUser = await storage.getBotUser(proof.userId);
      if (proofUser) {
        await bot.sendMessage(proofUser.telegramId,
          `✅ Ваше доказательство одобрено!\n\n` +
          `Получено: ${awardedHamsters} хамяфков\n` +
          `Спасибо за выполнение задания!`
        );
      }

      await bot.sendMessage(chatId, '✅ Доказательство одобрено! Пользователь получил ' + awardedHamsters + ' хамяфков.');

      log(`Reaction proof approved: ${proofId} by task owner ${user.nickname}`);
    } else if (action === 'rejected') {
      // Notify user with appeal option
      const appealText = `❌ Ваше доказательство отклонено владельцем задания.

🔄 Вы можете подать апелляцию, если считаете, что задание выполнено правильно.

При подаче апелляции ваше доказательство будет рассмотрено администратором.`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '📝 Подать апелляцию', callback_data: `appeal_proof_${proofId}` }],
          [{ text: '❌ Закрыть', callback_data: 'close_appeal' }]
        ]
      };

      const proofUser = await storage.getBotUser(proof.userId);
      if (proofUser) {
        await bot.sendMessage(proofUser.telegramId, appealText, { reply_markup: keyboard });
      }

      await bot.sendMessage(chatId, '❌ Доказательство отклонено. Пользователь уведомлен.');

      log(`Reaction proof rejected: ${proofId} by task owner ${user.nickname}`);
    }
  } catch (error) {
    log(`Error reviewing reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при проверке доказательства.');
  }
}

async function showEarnReactions(chatId: number, user: BotUser) {
  try {
    const reactionTasks = await storage.getPendingReactionTasks(user.id);

    // Filter out completed tasks and tasks with no remaining reactions
    const availableTasks = reactionTasks.filter(task => {
      const remainingReactions = parseInt(task.reactionsNeeded || '0') - parseInt(task.reactionsGot || '0');
      const hasRemainingBudget = parseInt(task.totalCost || '0') > 0;
      return remainingReactions > 0 && hasRemainingBudget && task.status === 'active';
    });

    if (availableTasks.length === 0) {
      await bot.sendMessage(chatId, `Задания на реакции

Пока нет доступных заданий.
Заходите позже!`, {
        reply_markup: {
          inline_keyboard: [
            [{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]
          ]
        }
      });
      return;
    }

    let earnText = `Задания на реакции

Доступные задания для заработка:

`;

    const buttons = [];

    for (const task of availableTasks.slice(0, 10)) {
      const remainingReactions = parseInt(task.reactionsNeeded || '0') - parseInt(task.reactionsGot || '0');

      earnText += `💰 Награда: ${task.pricePerReaction} хамяфков\n`;
      earnText += `📊 Осталось мест: ${remainingReactions}\n`;
      earnText += `\n`;

      const proofExists = await storage.hasReactionProofForUser(user.id, task.id);

      if (task.messageLink) {
        // For message link tasks - button to go to post and upload proof
        if (!proofExists) {
          buttons.push([
            { text: `Поставить реакцию`, url: task.messageLink },
            { text: `Скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      } else if (task.photoFileId) {
        // For photo tasks - button to view photo
        if (!proofExists) {
          buttons.push([
            { text: 'Посмотреть фото', callback_data: `view_reaction_photo_${task.id}` }
          ]);
          buttons.push([
            { text: `Отправить скриншот (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      } else {
        // Fallback for old tasks
        if (!proofExists) {
          buttons.push([
            { text: `Выполнить (+${task.pricePerReaction})`, callback_data: `upload_reaction_proof_${task.id}` }
          ]);
        }
      }

      // Add separator between tasks if there are more tasks
      if (availableTasks.indexOf(task) < availableTasks.length - 1) {
        earnText += `---\n\n`;
      }
    }

    buttons.push([{ text: 'Назад к меню заработка', callback_data: 'back_to_earn' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, earnText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing earn reactions: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке заданий на реакции.');
  }
}


// Utility functions
function isValidTelegramLink(link: string): boolean {
  const patterns = [
    /^@[a-zA-Z0-9_]{5,32}$/,
    /^https:\/\/t\.me\/[a-zA-Z0-9_]{5,32}$/
  ];

  return patterns.some(pattern => pattern.test(link));
}

function extractTitleFromLink(link: string): string {
  if (link.startsWith('@')) {
    return link;
  }

  const match = link.match(/t\.me\/([a-zA-Z0-9_]+)/);
  return match ? `@${match[1]}` : link;
}

async function notifyAdminAdCreated(user: BotUser, adInfo: any, title: string) {
  try {
    const typeText = adInfo.type === 'channel' ? 'канал' : 'чат';

    const adminMessage = `Создана новая реклама!

Пользователь: ${user.nickname} (${user.telegramId})
Тип: ${typeText}
Ссылка: ${adInfo.link}
Название: ${title}
Общая сумма: ${adInfo.totalAmount} хамяфек
Цена за подписчика: ${adInfo.price} хамяфек
Цель подписчиков: ${adInfo.subscribers}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new ad: ${title} by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin ad notification: ${error}`);
  }
}

async function notifyAdminPostViewAdCreated(user: BotUser, adInfo: any) {
  try {
    const adminMessage = `Создана новая реклама просмотра постов!

Пользователь: ${user.nickname} (${user.telegramId})
Канал: ${adInfo.title}
Ссылка: ${adInfo.channelLink}
Цена за просмотр: ${adInfo.price} хамяфек
Количество просмотров: ${adInfo.views}
Общая сумма: ${adInfo.totalAmount} хамяфек
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for new post view ad by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin post view ad notification: ${error}`);
  }
}

async function notifyAdminReactionTaskForReview(user: BotUser, task: any, reactionType: number) {
  try {
    const adminMessage = `Новое задание на реакцию для проверки!

Автор: ${user.nickname} (${user.telegramId})
Тип: ${reactionType === 1 ? 'Любая реакция' : 'Реакция на фото'}
Цена: ${task.pricePerReaction} хамяфков
Нужно: ${task.reactionsNeeded} реакций
Общая стоимость: ${task.totalCost} хамяфков
Фото: ${task.photoFileId ? 'Прикреплено' : 'Нет'}
Дата: ${new Date().toLocaleString('ru-RU')}`;

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Проверить', callback_data: `review_reaction_proof_approve_${task.id}_${user.id}` }], // Dummy proofId and userId for admin review
        [{ text: 'Отклонить', callback_data: `review_reaction_proof_reject_${task.id}_${user.id}` }]
      ]
    };

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction task review by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin reaction task review notification: ${error}`);
  }
}

async function notifyAdminReactionProofForReview(user: BotUser, taskId: string, proofPhotoId: string, proofId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    const adminMessage = `Новое доказательство реакции для проверки!

Пользователь: ${user.nickname} (${user.telegramId})
Задание: ${task?.title || `ID: ${taskId}`}
Награда: ${task?.pricePerReaction || 600} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}

Отправьте /admin_menu для проверки доказательств`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction proof review by ${user.nickname} for task ${taskId}`);
  } catch (error) {
    log(`Error sending admin reaction proof review notification: ${error}`);
  }
}

async function notifyAdminReactionProofReview(adminUser: BotUser, task: any, proof: any, action: string, awardedHamsters: number) {
  try {
    const adminMessage = `Проверка доказательства реакции завершена!

Администратор: ${adminUser.nickname} (${adminUser.telegramId})
Пользователь: ${proof.userId}
Задание: ${task.title || `ID: ${task.id}`}
Действие: ${action === 'approve' ? 'Одобрено' : 'Отклонено'}
Награждено: ${awardedHamsters} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for reaction proof review result: ${action} for user ${proof.userId} on task ${task.id}`);
  } catch (error) {
    log(`Error sending admin reaction proof review result notification: ${error}`);
  }
}

// Real subscription check function
async function checkBotAdminRights(link: string): Promise<{ isAdmin: boolean; error: boolean; message?: string }> {
  try {
    // Extract channel/chat username from link
    let chatUsername = link;
    if (chatUsername.includes('t.me/')) {
      chatUsername = '@' + chatUsername.split('t.me/')[1];
    }

    // Extract bot ID from token (format: "bot_id:token")
    const botId = BOT_TOKEN.split(':')[0];

    // Get bot's own member info
    const botMember = await bot.getChatMember(chatUsername, parseInt(botId));

    // Bot must be administrator or creator to track subscriptions
    const isAdmin = ['administrator', 'creator'].includes(botMember.status);

    if (!isAdmin) {
      return { 
        isAdmin: false, 
        error: false, 
        message: 'Бот не является администратором в этом канале/чате. Добавьте бота в качестве администратора для отслеживания подписок.'
      };
    }

    return { isAdmin: true, error: false };
  } catch (error: any) {
    log(`Error checking bot admin rights: ${error}`);
    return { 
      isAdmin: false, 
      error: true, 
      message: 'Не удалось проверить права бота. Убедитесь, что бот добавлен в канал/чат как администратор.'
    };
  }
}

async function checkRealSubscription(telegramId: string, link: string): Promise<{ subscribed: boolean; error: boolean }> {
  try {
    // Extract channel/chat username from link
    let chatUsername = link;
    if (chatUsername.includes('t.me/')) {
      chatUsername = '@' + chatUsername.split('t.me/')[1];
    }

    // Check if user is member of the channel/chat
    const chatMember = await bot.getChatMember(chatUsername, parseInt(telegramId));

    // User is subscribed if they are member, administrator, or creator
    const isSubscribed = ['member', 'administrator', 'creator'].includes(chatMember.status);
    return { subscribed: isSubscribed, error: false };
  } catch (error: any) {
    // Don't log every single error - too spammy
    // Only log if it's not a "chat not found" error
    if (!error.message?.includes('chat not found')) {
      log(`Error checking real subscription: ${error}`);
    }
    return { subscribed: false, error: true }; // Indicate this was an error, not unsubscription
  }
}

// Schedule unsubscribe check in 7 days
async function scheduleUnsubscribeCheck(userId: string, taskId: string, rewardAmount: number, penaltyAmount: number = 2000) {
  // Check if penalty check already exists for this user and task
  const existingCheck = await storage.getPenaltyCheckByUserAndTask(userId, taskId);
  if (existingCheck) {
    log(`Penalty check already exists for user ${userId}, task ${taskId}, skipping creation`);
    return;
  }

  // Store penalty check data
  const penaltyCheck = {
    userId,
    taskId,
    rewardAmount: rewardAmount.toString(),
    penaltyAmount: penaltyAmount.toString(),
    checkDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), // 7 days from now
    checked: false,
    penaltyApplied: false,
    createdAt: new Date().toISOString()
  };

  // Save to storage
  await storage.createPenaltyCheck(penaltyCheck);

  log(`Scheduled penalty check for user ${userId}, task ${taskId} in 7 days with ${penaltyAmount} hamsters penalty`);
}

// Function to check all pending penalties (check every 3 seconds)
async function checkPendingPenalties() {
  try {
    const pendingChecks = await storage.getPendingPenaltyChecks();

    for (const check of pendingChecks) {
      // Skip if penalty was already applied
      if (check.penaltyApplied) {
        await storage.updatePenaltyCheck(check.id, { checked: true });
        continue;
      }

      const user = await storage.getBotUser(check.userId);
      const task = await storage.getAdTask(check.taskId);

      if (!user || !task) {
        // Mark as checked if user/task not found
        await storage.updatePenaltyCheck(check.id, { checked: true });
        continue;
      }

      // Check if penalty period has expired
      const checkDate = new Date(check.checkDate);
      const now = new Date();

      if (now >= checkDate) {
        // Period expired - no more penalty risk
        log(`7-day penalty period expired for user ${user.nickname}, task ${task.title} - no penalty will be applied`);
        await storage.updatePenaltyCheck(check.id, { checked: true });
      } else {
        // Still within penalty period - check if user is subscribed
        const subscriptionResult = await checkRealSubscription(user.telegramId, task.link);

        if (subscriptionResult.error) {
          // Network or API error - skip this check and try again later
          log(`Skipping penalty check for user ${user.nickname} due to network error`);
          continue;
        }

        if (!subscriptionResult.subscribed) {
          // User actually unsubscribed within penalty period - apply penalty immediately
          const currentHamsters = parseInt(user.hamsters || '0');
          const penaltyAmount = parseInt(check.penaltyAmount);
          const newBalance = Math.max(0, currentHamsters - penaltyAmount);

          await storage.updateBotUser(user.id, {
            hamsters: newBalance.toString()
          });

          // Notify user about penalty
          await bot.sendMessage(user.telegramId,
            `❌ ШТРАФ ПРИМЕНЕН ❌\n\n` +
            `Вы отписались от ${task.type === 'channel' ? 'канала' : 'чата'}: ${task.title}\n\n` +
            `💸 Списано ${penaltyAmount} хамяфков\n` +
            `💰 Текущий баланс: ${newBalance} хамяфков\n\n` +
            `⚠️ Не отписывайтесь в течение 7 дней после получения награды!`
          );

          // Notify admin about penalty
          await notifyAdminPenalty(user.nickname || user.telegramId, user.telegramId, penaltyAmount.toString(), `Отписка от ${task.type === 'channel' ? 'канала' : 'чата'}: ${task.title}`);

          log(`Penalty applied: ${penaltyAmount} hamsters deducted from user ${user.nickname} for task ${task.title} (unsubscribed within 7 days)`);

          // Mark as penalty applied and completed
          await storage.updatePenaltyCheck(check.id, {
            checked: true,
            penaltyApplied: true
          });
        }
        // If still subscribed within penalty period, continue monitoring
      }
    }
  } catch (error) {
    log(`Error checking pending penalties: ${error}`);
  }
}



// Balance check function
async function handleBalanceCheck(msg: any) {
  try {
    const userId = msg.from?.id.toString();
    const chatId = msg.chat.id;

    if (!userId) {
      return;
    }

    // Get user from storage
    const user = await storage.getBotUserByTelegramId(userId);

    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const balance = parseInt(user.hamsters || '0');

    await bot.sendMessage(chatId, `${user.nickname}, ваш баланс: ${balance} хамяфков`, {
      reply_to_message_id: msg.message_id
    });

    log(`Balance check for user ${user.nickname}: ${balance} hamsters`);
  } catch (error: any) {
    log(`Error handling balance check: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при проверке баланса.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Hamsters transfer function
async function handleHamstersTransfer(msg: any) {
  try {
    const senderId = msg.from?.id.toString();
    const receiverId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';
    const chatId = msg.chat.id;

    if (!senderId || !receiverId || senderId === receiverId) {
      return; // Invalid transfer
    }

    // Parse amount from message (х 100, х100, Х 100, etc.)
    const amountMatch = text.match(/[хХ]\s*(\d+)/);
    if (!amountMatch) {
      return; // Invalid format
    }

    const amount = parseInt(amountMatch[1]);
    if (isNaN(amount) || amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма для передачи.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (amount < 10) {
      await bot.sendMessage(chatId, 'Минимальная сумма для передачи: 10 хамяфков.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get sender and receiver users
    const senderUser = await storage.getBotUserByTelegramId(senderId);
    const receiverUser = await storage.getBotUserByTelegramId(receiverId);

    if (!senderUser || !senderUser.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (!receiverUser || !receiverUser.isRegistered) {
      await bot.sendMessage(chatId, 'Получатель не зарегистрирован в боте.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check sender balance
    const senderBalance = parseInt(senderUser.hamsters || '0');
    if (senderBalance < amount) {
      await bot.sendMessage(chatId, `У вас недостаточно хамяфков. Ваш баланс: ${senderBalance} хамяфков.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Perform transfer
    const newSenderBalance = senderBalance - amount;
    const receiverBalance = parseInt(receiverUser.hamsters || '0');
    const newReceiverBalance = receiverBalance + amount;

    // Update balances
    await storage.updateBotUser(senderUser.id, { hamsters: newSenderBalance.toString() });
    await storage.updateBotUser(receiverUser.id, { hamsters: newReceiverBalance.toString() });

    // Send confirmation message
    const senderName = senderUser.nickname;
    const receiverName = receiverUser.nickname;

    await bot.sendMessage(chatId,
      `${senderName} передал ${amount} хамяфков ${receiverName}`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Notify sender and receiver in private messages
    try {
      await bot.sendMessage(senderUser.telegramId,
        `Вы передали ${amount} хамяфков пользователю ${receiverName}.\n` +
        `Ваш новый баланс: ${newSenderBalance} хамяфков.`
      );
    } catch (error) {
      // Ignore if can't send private message to sender
    }

    try {
      await bot.sendMessage(receiverUser.telegramId,
        `Вы получили ${amount} хамяфков от пользователя ${senderName}.\n` +
        `Ваш новый баланс: ${newReceiverBalance} хамяфков.`
      );
    } catch (error) {
      // Ignore if can't send private message to receiver
    }

    // Notify admin about transfer
    await notifyAdminTransfer(senderUser, receiverUser, amount, newSenderBalance, newReceiverBalance);

    log(`Hamsters transfer: ${senderName} -> ${receiverName}, amount: ${amount}`);
  } catch (error: any) {
    log(`Error handling hamsters transfer: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при передаче хамяфков.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Notify admin about hamsters transfer
async function notifyAdminTransfer(sender: BotUser, receiver: BotUser, amount: number, senderBalance: number, receiverBalance: number) {
  try {
    const adminMessage = `Передача хамяфков!

От: ${sender.nickname} (${sender.telegramId})
Кому: ${receiver.nickname} (${receiver.telegramId})
Сумма: ${amount} хамяфков

Баланс отправителя: ${senderBalance} хамяфков
Баланс получателя: ${receiverBalance} хамяфков
Дата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for transfer: ${sender.nickname} -> ${receiver.nickname}`);
  } catch (error) {
    log(`Error sending admin transfer notification: ${error}`);
  }
}

// Casino roulette system
const rouletteBets = new Map<string, { userId: string, color: 'red' | 'black', amount: number, nickname: string }>();

// Handle roulette bet (х к 100 or х ч 100)
async function handleRouletteBet(msg: any) {
  try {
    const userId = msg.from?.id.toString();
    const chatId = msg.chat.id;
    const text = msg.text || '';

    if (!userId) return;

    // Parse bet: х к 100 or х ч 100
    const betMatch = text.toLowerCase().match(/^х\s+([кч])\s+(\d+)$/);
    if (!betMatch) return;

    const colorLetter = betMatch[1];
    const amount = parseInt(betMatch[2]);
    const color = colorLetter === 'к' ? 'red' : 'black';

    if (isNaN(amount) || amount <= 0) {
      await bot.sendMessage(chatId, 'Неверная сумма ставки.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    if (amount < 10) {
      await bot.sendMessage(chatId, 'Минимальная ставка: 10 хамяфков.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get user from storage
    const user = await storage.getBotUserByTelegramId(userId);
    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вы не зарегистрированы в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check user balance
    const userBalance = parseInt(user.hamsters || '0');
    if (userBalance < amount) {
      await bot.sendMessage(chatId, `У вас недостаточно хамяфков. Ваш баланс: ${userBalance} хамяфков.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Store bet
    const betKey = `${chatId}_${userId}`;
    rouletteBets.set(betKey, {
      userId,
      color,
      amount,
      nickname: user.nickname
    });

    const colorText = color === 'red' ? 'красный' : 'черный';
    await bot.sendMessage(chatId,
      `${user.nickname} поставил ${amount} хамяфков на ${colorText}!\n\n` +
      `Для запуска рулетки напишите: х го`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`Roulette bet: ${user.nickname} bet ${amount} on ${color}`);
  } catch (error: any) {
    log(`Error handling roulette bet: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при размещении ставки.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Handle roulette spin (х го)
async function handleRouletteSpin(msg: any) {
  try {
    const chatId = msg.chat.id;
    const spinUserId = msg.from?.id.toString();

    if (!spinUserId) return;

    // Get all bets for this chat
    const chatBets = [];
    for (const [key, bet] of rouletteBets.entries()) {
      if (key.startsWith(`${chatId}_`)) {
        chatBets.push({ key, ...bet });
      }
    }

    if (chatBets.length === 0) {
      await bot.sendMessage(chatId, 'Нет активных ставок для рулетки!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Generate random color (50/50 chance)
    const winningColor = Math.random() >= 0.5 ? 'red' : 'black';
    const colorText = winningColor === 'red' ? 'красный' : 'черный';
    const colorCircle = winningColor === 'red' ? '🔴' : '⚫';

    await bot.sendMessage(chatId,
      `🎰 РУЛЕТКА КРУТИТСЯ... 🎰\n\n` +
      `${colorCircle} Выпал ${colorText}! ${colorCircle}`,
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Process all bets
    const winners = [];
    const losers = [];

    for (const bet of chatBets) {
      const user = await storage.getBotUserByTelegramId(bet.userId);
      if (!user) continue;

      const currentBalance = parseInt(user.hamsters || '0');

      if (bet.color === winningColor) {
        // Winner: gets 2x their bet
        const winAmount = bet.amount * 2;
        const newBalance = currentBalance + winAmount;

        await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

        winners.push({
          nickname: bet.nickname,
          bet: bet.amount,
          won: winAmount,
          newBalance
        });
      } else {
        // Loser: loses their bet
        const newBalance = Math.max(0, currentBalance - bet.amount);

        await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

        losers.push({
          nickname: bet.nickname,
          lost: bet.amount,
          newBalance
        });
      }

      // Remove bet
      rouletteBets.delete(bet.key);
    }

    // Send results
    let resultText = `🎰 РЕЗУЛЬТАТЫ РУЛЕТКИ 🎰\n\n`;
    resultText += `${colorCircle} Выпал: ${colorText} ${colorCircle}\n\n`;

    if (winners.length > 0) {
      resultText += `🏆 ПОБЕДИТЕЛИ:\n`;
      for (const winner of winners) {
        resultText += `• ${winner.nickname}: +${winner.won} хамяфков (баланс: ${winner.newBalance})\n`;
      }
      resultText += `\n`;
    }

    if (losers.length > 0) {
      resultText += `💸 ПРОИГРАВШИЕ:\n`;
      for (const loser of losers) {
        resultText += `• ${loser.nickname}: -${loser.lost} хамяфков (баланс: ${loser.newBalance})\n`;
      }
    }

    await bot.sendMessage(chatId, resultText);

    // Notify admin about roulette results
    await notifyAdminRoulette(chatId, winningColor, winners, losers);

    log(`Roulette spin in chat ${chatId}: ${winningColor} won, ${winners.length} winners, ${losers.length} losers`);
  } catch (error: any) {
    log(`Error handling roulette spin: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при запуске рулетки.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Notify admin about roulette results
async function notifyAdminRoulette(chatId: number, winningColor: string, winners: any[], losers: any[]) {
  try {
    const colorText = winningColor === 'red' ? 'красный' : 'черный';

    let adminMessage = `🎰 Рулетка в чате ${chatId}!\n\n`;
    adminMessage += `Выпал: ${colorText}\n`;
    adminMessage += `Победителей: ${winners.length}\n`;
    adminMessage += `Проигравших: ${losers.length}\n\n`;

    if (winners.length > 0) {
      adminMessage += `Победители:\n`;
      for (const winner of winners) {
        adminMessage += `• ${winner.nickname}: +${winner.won} хамяфков\n`;
      }
    }

    if (losers.length > 0) {
      adminMessage += `\nПроигравшие:\n`;
      for (const loser of losers) {
        adminMessage += `• ${loser.nickname}: -${loser.lost} хамяфков\n`;
      }
    }

    adminMessage += `\nДата: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for roulette in chat ${chatId}`);
  } catch (error) {
    log(`Error sending admin roulette notification: ${error}`);
  }
}

// Task Management Functions
async function showMyTasks(chatId: number, user: BotUser) {
  try {
    const userTasks = await storage.getUserAdTasks(user.id);

    if (userTasks.length === 0) {
      await bot.sendMessage(chatId, `Мои задания

У вас пока нет активных заданий.`);
      return;
    }

    let tasksText = `Мои задания

Ваши активные задания:

`;

    const buttons = [];

    for (const task of userTasks) {
      const subscribersGot = parseInt(task.subscribersGot || '0');
      const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
      const remainingSubscribers = subscribersNeeded - subscribersGot;
      const isCompleted = remainingSubscribers <= 0;

      tasksText += `📝 ${task.title}\n`;
      tasksText += `🔗 ${task.link}\n`;
      tasksText += `👥 Подписчики: ${subscribersGot}/${subscribersNeeded}\n`;
      tasksText += `💰 Осталось: ${task.remainingAmount} хамяфков\n`;
      tasksText += `📊 Статус: ${isCompleted ? '✅ Завершено' : '🔄 В процессе'}\n\n`;

      // Можно удалить только незавершенные задания
      if (!isCompleted) {
        buttons.push([{
          text: `🗑 Удалить "${task.title}"`,
          callback_data: `delete_task_${task.id}`
        }]);
      }
    }

    buttons.push([{ text: '↩️ Назад', callback_data: 'additional_menu' }]);

    const keyboard = {
      inline_keyboard: buttons
    };

    await bot.sendMessage(chatId, tasksText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing my tasks: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке ваших заданий.');
  }
}

async function deleteUserTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);

    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'Задание не найдено или у вас нет прав для его удаления.');
      return;
    }

    // Проверяем, что задание еще активно (не удалено ранее)
    if (!task.isActive) {
      await bot.sendMessage(chatId, `❌ Задание "${task.title}" уже было удалено ранее.`);
      return;
    }

    const subscribersGot = parseInt(task.subscribersGot || '0');
    const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
    const isCompleted = subscribersGot >= subscribersNeeded;

    if (isCompleted) {
      await bot.sendMessage(chatId, `❌ Нельзя удалить завершенное задание "${task.title}".

Все подписчики уже получили награду.`);
      return;
    }

    // Правильный подсчет возврата средств
    const rewardPerSubscriber = parseInt(task.rewardPerSubscriber || '600');
    const remainingSubscribers = subscribersNeeded - subscribersGot;
    const refundAmount = remainingSubscribers * rewardPerSubscriber;

    const confirmText = `⚠️ Подтвердите удаление задания

📝 Задание: ${task.title}
🔗 Ссылка: ${task.link}
👥 Выполнено: ${subscribersGot}/${subscribersNeeded}
💰 К возврату: ${refundAmount} хамяфков

${subscribersGot > 0 ? `⚠️ Задание частично выполнено! ${subscribersGot} подписчиков уже получили награду.` : ''}

Вы уверены, что хотите удалить это задание?`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: '✅ Да, удалить', callback_data: `confirm_delete_task_${taskId}` },
          { text: '❌ Отмена', callback_data: `cancel_delete_task_${taskId}` }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error deleting user task: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при попытке удалить задание.');
  }
}

async function confirmDeleteTask(chatId: number, user: BotUser, taskId: string) {
  try {
    const task = await storage.getAdTask(taskId);

    if (!task || task.creatorId !== user.id) {
      await bot.sendMessage(chatId, 'Задание не найдено или у вас нет прав для его удаления.');
      return;
    }

    // Проверяем, что задание еще активно
    if (!task.isActive) {
      await bot.sendMessage(chatId, `❌ Задание "${task.title}" уже было удалено ранее.`);
      return;
    }

    const subscribersGot = parseInt(task.subscribersGot || '0');
    const subscribersNeeded = parseInt(task.subscribersNeeded || '0');
    const isCompleted = subscribersGot >= subscribersNeeded;

    if (isCompleted) {
      await bot.sendMessage(chatId, `❌ Нельзя удалить завершенное задание "${task.title}".`);
      return;
    }

    // Правильно рассчитываем возврат: количество оставшихся подписчиков * цену за подписчика
    const rewardPerSubscriber = parseInt(task.rewardPerSubscriber || '600');
    const remainingSubscribers = subscribersNeeded - subscribersGot;
    const refundAmount = remainingSubscribers * rewardPerSubscriber;
    const userCurrentBalance = parseInt(user.hamsters || '0');
    const newBalance = userCurrentBalance + refundAmount;

    // Обновляем баланс пользователя
    await storage.updateBotUser(user.id, { hamsters: newBalance.toString() });

    // Помечаем задание как неактивное
    await storage.updateAdTask(taskId, { isActive: false });

    // Отправляем подтверждение
    await bot.sendMessage(chatId, `✅ Задание "${task.title}" успешно удалено!

💰 Возвращено хамяфков: ${refundAmount}
💳 Ваш новый баланс: ${newBalance} хамяфков

${subscribersGot > 0 ? `📊 Задание было частично выполнено: ${subscribersGot} из ${subscribersNeeded} подписчиков получили награду.` : ''}`);

    // Уведомляем админа
    await notifyAdminTaskDeletion(user, task, refundAmount, subscribersGot, subscribersNeeded);

    // Возвращаемся к списку заданий
    setTimeout(() => showMyTasks(chatId, user), 2000);

    log(`Task deleted by user: ${task.title} by ${user.nickname}, refund: ${refundAmount}`);
  } catch (error) {
    log(`Error confirming task deletion: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении задания.');
  }
}

async function notifyAdminTaskDeletion(user: BotUser, task: AdTask, refundAmount: number, subscribersGot: number, subscribersNeeded: number) {
  try {
    const adminMessage = `🗑 Задание удалено пользователем!

👤 Пользователь: ${user.nickname} (${user.telegramId})
📝 Задание: ${task.title}
🔗 Ссылка: ${task.link}
👥 Выполнено: ${subscribersGot}/${subscribersNeeded}
💰 Возвращено: ${refundAmount} хамяфков
📅 Дата удаления: ${new Date().toLocaleString('ru-RU')}`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notification sent for task deletion: ${task.title} by ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin task deletion notification: ${error}`);
  }
}

// Function to process web messages and send them via bot
export async function processWebMessages() {
  try {
    const webMessages = await storage.getUnprocessedWebMessages();

    for (const message of webMessages) {
      // Skip messages without text or target
      if (!message.messageText || (!message.targetUserId && !message.targetChatId)) {
        await storage.markWebMessageAsProcessed(message.id, false);
        continue;
      }

      try {
        const targetId = message.targetUserId || message.targetChatId;
        await bot.sendMessage(targetId, message.messageText);

        // Mark as processed
        await storage.markWebMessageAsProcessed(message.id);

        // Save the sent message to regular messages table
        await storage.createMessage({
          telegramChatId: targetId,
          telegramUserId: 'web',
          userName: 'Администратор',
          messageText: message.messageText,
          messageType: 'text',
          isFromBot: true
        });

        log(`Web message sent to ${targetId}: ${message.messageText}`);
      } catch (error) {
        log(`Error sending web message to ${message.targetUserId || message.targetChatId}: ${error}`);

        // Mark as failed
        await storage.markWebMessageAsProcessed(message.id, false);
      }
    }
  } catch (error) {
    log(`Error processing web messages: ${error}`);
  }
}

// Mute and admin management functions
async function handleMuteCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Parse mute command: х мут 1день спам
    const muteMatch = text.match(/^х\s+мут\s+(\d+\s*(?:минут?|час|часа|часов|день|дня|дней|недел[яи]|месяц|месяца|месяцев))\s*(.*)$/i);
    if (!muteMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х мут [время] [причина]\n\nПримеры времени:\n• 30 минут\n• 2 часа\n• 1 день\n• 1 неделя', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const durationText = muteMatch[1].trim();
    const reason = muteMatch[2].trim() || 'Не указана';

    // Check if moderator has rights (moderator rights OR custom role with mute permission)
    const hasModeratorRights = await checkModeratorRights(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'mute');

    if (!hasModeratorRights && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse duration to milliseconds
    const duration = parseDuration(durationText);
    if (!duration) {
      await bot.sendMessage(chatId, 'Неверный формат времени!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const muteUntil = new Date(Date.now() + duration).toISOString();

    // Create mute record
    await storage.createChatMute({
      chatId: chatId,
      userId: targetUserId,
      mutedBy: moderatorId,
      muteReason: reason,
      muteDuration: duration.toString(),
      muteUntil: muteUntil,
      isActive: true
    });

    // Immediately restrict user permissions (but don't delete messages)
    try {
      await bot.restrictChatMember(chatId, parseInt(targetUserId), {
        permissions: {
          can_send_messages: false,
          can_send_media_messages: false,
          can_send_other_messages: false,
          can_add_web_page_previews: false,
          can_send_polls: false,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false
        }
      });
      log(`User ${targetUserId} muted - permissions restricted in chat ${chatId}`);
    } catch (error) {
      log(`Could not restrict user permissions: ${error}`);
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} получил мут на ${durationText}\n` +
      `Модератор: ${moderatorName}\n` +
      `Причина: ${reason}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    // Schedule unmute
    setTimeout(async () => {
      await handleUnmute(chatId, targetUserId, targetUsername);
    }, duration);

    log(`User ${targetUserId} muted in chat ${chatId} by ${moderatorId} for ${durationText}`);
  } catch (error: any) {
    log(`Error handling mute command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды мута.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAppointAdmin(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначать администраторов!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if target is already admin
    const isAlreadyAdmin = await storage.isChatAdmin(chatId, targetUserId);
    if (isAlreadyAdmin) {
      await bot.sendMessage(chatId, 'Пользователь уже является администратором!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Appoint admin
    await storage.createChatAdmin({
      chatId: chatId,
      userId: targetUserId,
      appointedBy: ownerId
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} назначен администратором бота в этом чате\n` +
      `Теперь может использовать команды модерации (мут)\n` +
      `Назначил: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} appointed as admin in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling admin appointment: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении администратора.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowAdmins(msg: any) {
  try {
    const chatId = msg.chat.id.toString();

    // Получаем настройки чата
    const chatSettings = await storage.getChatSettings(chatId);

    // Получаем создателя чата из Telegram
    let chatCreator: any = null;
    try {
      const chatAdmins = await bot.getChatAdministrators(chatId);
      chatCreator = chatAdmins.find(admin => admin.status === 'creator' && !admin.user.is_bot);
    } catch (error) {
      log(`Error getting chat creator: ${error}`);
    }

    // Получаем админов, назначенных ботом
    const botAdmins = await storage.getAllChatAdmins(chatId);

    // Получаем всех пользователей с ролями
    const allRoleAssignments = await storage.getRoleAssignmentsByChat(chatId);

    let adminText = 'Администраторы чата:\n\n';

    // Показываем создателя или фейкового создателя
    if (chatSettings?.fakeCreatorId) {
      // Показываем фейкового создателя
      try {
        const chatMember = await bot.getChatMember(chatId, parseInt(chatSettings.fakeCreatorId));
        const user = chatMember.user;
        const displayName = user.username ? `@${user.username}` : user.first_name;
        adminText += `Создатель: ${displayName}\n\n`;
      } catch (error) {
        // Если не удается получить информацию из Telegram, берем из наших пользователей
        const botUser = await storage.getBotUserByTelegramId(chatSettings.fakeCreatorId);
        const displayName = botUser?.nickname || 'Неизвестный пользователь';
        adminText += `Создатель: ${displayName}\n\n`;
      }
    } else if (chatCreator && !chatSettings?.creatorHidden) {
      // Показываем настоящего создателя, если он не скрыт
      const user = chatCreator.user;
      const displayName = user.username ? `@${user.username}` : user.first_name;
      adminText += `Создатель: ${displayName}\n\n`;
    }

    // Показываем админов
    if (botAdmins.length > 0) {
      adminText += 'Админы:\n';
      for (const admin of botAdmins) {
        try {
          const chatMember = await bot.getChatMember(chatId, parseInt(admin.userId));
          const user = chatMember.user;
          const displayName = user.username ? `@${user.username}` : user.first_name;
          adminText += `${displayName}\n`;
        } catch (error) {
          // Если не удается получить информацию из Telegram, берем из наших пользователей
          const botUser = await storage.getBotUserByTelegramId(admin.userId);
          const displayName = botUser?.nickname || 'Неизвестный пользователь';
          adminText += `${displayName}\n`;
        }
      }
    }

    // Показываем пользователей с ролями
    if (allRoleAssignments.length > 0) {
      const roleUsers = new Map();

      for (const assignment of allRoleAssignments) {
        const role = await storage.getCustomRole(assignment.roleId);
        if (role) {
          if (!roleUsers.has(assignment.userId)) {
            roleUsers.set(assignment.userId, []);
          }
          roleUsers.get(assignment.userId).push(role.displayName);
        }
      }

      if (roleUsers.size > 0) {
        if (botAdmins.length > 0) {
          adminText += '\n';
        }
        adminText += 'Роли:\n';

        for (const [userId, roles] of roleUsers.entries()) {
          try {
            const chatMember = await bot.getChatMember(chatId, parseInt(userId));
            const user = chatMember.user;
            const displayName = user.username ? `@${user.username}` : user.first_name;
            adminText += `${displayName} - ${roles.join(', ')}\n`;
          } catch (error) {
            // Если не удается получить информацию из Telegram, берем из наших пользователей
            const botUser = await storage.getBotUserByTelegramId(userId);
            const displayName = botUser?.nickname || 'Неизвестныйпользователь';
            adminText += `${displayName} - ${roles.join(', ')}\n`;
          }
        }
      }
    }

    if (botAdmins.length === 0 && allRoleAssignments.length === 0) {
      adminText += 'Других админов нет.';
    }

    await bot.sendMessage(chatId, adminText, {
      reply_to_message_id: msg.message_id
    });

    log(`Admin list shown in chat ${chatId}`);
  } catch (error: any) {
    log(`Error showing admins: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при получении списка администраторов.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowMyInfo(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) {
      return;
    }

    // Получаем пользователя из бота
    const user = await storage.getBotUserByTelegramId(userId);

    if (!user || !user.isRegistered) {
      await bot.sendMessage(chatId, 'Вам нужно зарегистрироваться в боте. Напишите боту в личные сообщения для регистрации.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Определяем роль пользователя в чате
    let userRole = 'участник';

    try {
      // Сначала проверяем админов бота
      const isAdmin = await storage.isChatAdmin(chatId, userId);
      if (isAdmin) {
        userRole = 'админ';
      } else {
        // Проверяем пользовательские роли
        const userRoles = await storage.getUserRoles(chatId, userId);
        if (userRoles.length > 0) {
          userRole = userRoles.map(role => role.displayName).join(', ');
        } else {
          // Только если нет роли в боте, проверяем статус в Telegram
          const chatMember = await bot.getChatMember(chatId, parseInt(userId));

          if (chatMember.status === 'creator') {
            userRole = 'создатель';
          } else if (chatMember.status === 'administrator') {
            userRole = 'администратор Telegram';
          }
          // Если обычный участник, роль остается 'участник'
        }
      }
    } catch (error) {
      log(`Error getting user chat status: ${error}`);
      // Если ошибка, проверяем только наши данные
      const isAdmin = await storage.isChatAdmin(chatId, userId);
      if (isAdmin) {
        userRole = 'админ';
      } else {
        const userRoles = await storage.getUserRoles(chatId, userId);
        if (userRoles.length > 0) {
          userRole = userRoles.map(role => role.displayName).join(', ');
        }
      }
    }

    const infoText = `Вы ${user.nickname}, а в этом чате ${userRole}`;

    await bot.sendMessage(chatId, infoText, {
      reply_to_message_id: msg.message_id
    });

    log(`User info shown for ${user.nickname} in chat ${chatId}`);
  } catch (error: any) {
    log(`Error showing user info: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при получении информации о пользователе.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRemoveAdmin(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может снимать администраторов!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if target is admin
    const isAdmin = await storage.isChatAdmin(chatId, targetUserId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'Пользователь не является администратором!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Remove admin
    await storage.removeChatAdmin(chatId, targetUserId);

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} снят с должности администратора бота\n` +
      `Больше не может использовать команды модерации\n` +
      `Снял: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} removed as admin in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling admin removal: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при снятии администратора.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function checkCustomRolePermission(chatId: string, userId: string, permission: string): Promise<boolean> {
  try {
    // Get user's role assignments for this chat
    const assignments = await storage.getRoleAssignmentsByUser(userId, chatId);

    for (const assignment of assignments) {
      const role = await storage.getCustomRole(assignment.roleId);
      if (role && role.chatId === chatId) {
        const permissions = JSON.parse(role.permissions || '[]');
        if (permissions.includes(permission)) {
          log(`User ${userId} has permission ${permission} via role ${role.name} in chat ${chatId}`);
          return true;
        }
      }
    }

    log(`User ${userId} does not have permission ${permission} in chat ${chatId}`);
    return false;
  } catch (error) {
    log(`Error checking custom role permission: ${error}`);
    return false;
  }
}

async function checkModeratorRights(chatId: string, userId: string): Promise<boolean> {
  try {
    // Сначала проверяем, является ли пользователь владельцем чата в Telegram
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    if (chatMember.status === 'creator') {
      return true;
    }

    // Проверяем, назначен ли пользователь админом через нашего бота
    const isAppointedAdmin = await storage.isChatAdmin(chatId, userId);
    return isAppointedAdmin;
  } catch (error) {
    log(`Error checking moderator rights: ${error}`);
    return false;
  }
}

async function checkChatOwner(chatId: string, userId: string): Promise<boolean> {
  try {
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    return chatMember.status === 'creator';
  } catch (error) {
    log(`Error checking chat owner: ${error}`);
    return false;
  }
}

function parseDuration(durationText: string): number | null {
  const match = durationText.match(/(\d+)\s*(минут?|час|часа|часов|день|дня|дней|недел[яи]|месяц|месяца|месяцев)/i);
  if (!match) return null;

  const amount = parseInt(match[1]);
  const unit = match[2].toLowerCase();

  if (unit.includes('минут')) {
    return amount * 60 * 1000;
  } else if (unit.includes('час')) {
    return amount * 60 * 60 * 1000;
  } else if (unit.includes('день') || unit.includes('дня') || unit.includes('дней')) {
    return amount * 24 * 60 * 60 * 1000;
  } else if (unit.includes('недел')) {
    return amount * 7 * 24 * 60 * 60 * 1000;
  } else if (unit.includes('месяц')) {
    return amount * 30 * 24 * 60 * 60 * 1000;
  }

  return null;
}

async function handleUnmute(chatId: string, userId: string, username: string) {
  try {
    const activeMute = await storage.getActiveMute(chatId, userId);
    if (activeMute) {
      await storage.deactivateMute(activeMute.id);

      // Restore full user permissions - try multiple approaches
      let restored = false;

      // Method 1: Try to promote user (gives full member rights)
      try {
        await bot.promoteChatMember(chatId, parseInt(userId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false,
          can_manage_topics: false
        });
        log(`User ${userId} auto-unmuted via promote - permissions fully restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Auto-unmute promote method failed: ${error}`);
      }

      // Method 2: If promote failed, try ban and immediately unban to reset status
      if (!restored) {
        try {
          await bot.banChatMember(chatId, parseInt(userId));
          await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
          await bot.unbanChatMember(chatId, parseInt(userId));
          log(`User ${userId} auto-unmuted via ban/unban reset - permissions restored in chat ${chatId}`);
          restored = true;
        } catch (error) {
          log(`Auto-unmute ban/unban method failed: ${error}`);
        }
      }

      // Method 3: Final fallback - restrict with all permissions enabled
      if (!restored) {
        try {
          await bot.restrictChatMember(chatId, parseInt(userId), {
            permissions: {
              can_send_messages: true,
              can_send_media_messages: true,
              can_send_other_messages: true,
              can_add_web_page_previews: true,
              can_send_polls: true,
              can_invite_users: true,
              can_pin_messages: false,
              can_change_info: false
            }
          });
          log(`User ${userId} auto-unmuted via restrict - permissions restored in chat ${chatId}`);
          restored = true;
        } catch (error) {
          log(`Auto-unmute restrict method failed: ${error}`);
        }
      }

      if (!restored) {
        log(`Could not auto-restore user permissions for ${userId} - all methods failed`);
      }

      await bot.sendMessage(chatId, `${username} может снова общаться в чате`);
      log(`User ${userId} unmuted in chat ${chatId}`);
    }
  } catch (error) {
    log(`Error handling unmute: ${error}`);
  }
}

// Check expired mutes periodically
async function checkExpiredMutes() {
  try {
    const expiredMutes = await storage.getExpiredMutes();

    for (const mute of expiredMutes) {
      await storage.deactivateMute(mute.id);

      try {
        // Restore full user permissions
        await bot.restrictChatMember(mute.chatId, parseInt(mute.userId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: true,
          can_pin_messages: false,
          can_change_info: false
        });

        // Get user info for unmute message
        const user = await storage.getBotUserByTelegramId(mute.userId);
        const username = user?.nickname || 'Пользователь';

        await bot.sendMessage(mute.chatId, `${username} может снова общаться в чате`);
        log(`User ${mute.userId} automatically unmuted in chat ${mute.chatId}`);
      } catch (error) {
        log(`Error sending unmute message or restoring permissions: ${error}`);
      }
    }
  } catch (error) {
    log(`Error checking expired mutes: ${error}`);
  }
}

// Start checking expired mutes every minute
setInterval(checkExpiredMutes, 60 * 1000); // Check every minute

// Start periodic web message processing
setInterval(processWebMessages, 3000); // Check every 3 seconds

// Admin menu functions
async function showAdminMenu(chatId: number) {
  const appealedProofs = await storage.getAppealedReactionProofs();

  const adminText = `🔧 Админ панель

Доступные действия:

• Апелляции: ${appealedProofs.length} ожидают рассмотрения
• Статистика пользователей
• Управление заданиями`;

  const keyboard = {
    inline_keyboard: [
      [{ text: `📋 Апелляции (${appealedProofs.length})`, callback_data: 'view_appeals' }],
      [{ text: '📊 Статистика', callback_data: 'view_stats' }],
      [{ text: '🔙 Закрыть', callback_data: 'admin_menu' }] // Corrected callback_data to 'admin_menu' to go back
    ]
  };

  await bot.sendMessage(chatId, adminText, { reply_markup: keyboard });
}

async function showAppeals(chatId: number) {
  try {
    const appealedProofs = await storage.getAppealedReactionProofs();

    if (appealedProofs.length === 0) {
      await bot.sendMessage(chatId, '📋 Апелляции\n\nНет активных апелляций для рассмотрения.');
      return;
    }

    let appealsText = `📋 Апелляции (${appealedProofs.length})\n\n`;

    const buttons = [];

    for (const proof of appealedProofs.slice(0, 10)) {
      const user = await storage.getBotUser(proof.userId);
      const task = await storage.getReactionTask(proof.taskId);

      appealsText += `👤 ${user?.nickname || 'Неизвестен'}\n`;
      appealsText += `💰 Задание: ${task?.pricePerReaction || 600} хамяфков\n`;
      appealsText += `📅 ${new Date(proof.appealedAt || '').toLocaleDateString('ru-RU')}\n\n`;

      // Send photo
      if (proof.proofImageUrl) {
        await bot.sendPhoto(chatId, proof.proofImageUrl, {
          caption: `Апелляция от ${user?.nickname}\nЗадание: ${task?.pricePerReaction || 600} хамяфков`
        });
      }

      buttons.push([
        { text: `✅ Одобрить (${user?.nickname})`, callback_data: `admin_approve_appeal_${proof.id}` },
        { text: `❌ Отклонить (${user?.nickname})`, callback_data: `admin_reject_appeal_${proof.id}` }
      ]);
    }

    buttons.push([{ text: '🔙 Назад', callback_data: 'admin_menu' }]);

    const keyboard = { inline_keyboard: buttons };
    await bot.sendMessage(chatId, appealsText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing appeals: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при загрузке апелляций.');
  }
}

// Reaction proof review functions
async function approveReactionProof(chatId: number, taskOwner: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== taskOwner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'approved' });

    // Award user
    const awardedHamsters = parseInt(task.pricePerReaction || '600');
    await storage.addHamsters(proof.userId, awardedHamsters);

    // Update task progress
    const newReactionsGot = parseInt(task.reactionsGot || '0') + 1;
    await storage.updateReactionTask(proof.taskId, { reactionsGot: newReactionsGot.toString() });

    // Check if task is completed
    if (newReactionsGot >= parseInt(task.reactionsNeeded || '0')) {
      await storage.updateReactionTask(proof.taskId, { status: 'completed' });
    }

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `✅ Ваше доказательство одобрено!\n\n` +
        `Получено: ${awardedHamsters} хамяфков\n` +
        `Спасибо за выполнение задания!`
      );
    }

    await bot.sendMessage(chatId, '✅ Доказательство одобрено! Пользователь получил ' + awardedHamsters + ' хамяфков.');

    log(`Reaction proof approved: ${proofId} by task owner ${taskOwner.nickname}`);
  } catch (error) {
    log(`Error approving reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при одобрении доказательства.');
  }
}

async function rejectReactionProof(chatId: number, taskOwner: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    const task = await storage.getReactionTask(proof.taskId);
    if (!task || task.creatorId !== taskOwner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для проверки этого задания.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'rejected' });

    // Notify user with appeal option
    const appealText = `❌ Ваше доказательство отклонено владельцем задания.

🔄 Вы можете подать апелляцию, если считаете, что задание выполнено правильно.

При подаче апелляции ваше доказательство будет рассмотрено администратором.`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '📝 Подать апелляцию', callback_data: `appeal_proof_${proofId}` }],
        [{ text: '❌ Закрыть', callback_data: 'close_appeal' }]
      ]
    };

    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId, appealText, { reply_markup: keyboard });
    }

    await bot.sendMessage(chatId, '❌ Доказательство отклонено. Пользователь уведомлен.');

    log(`Reaction proof rejected: ${proofId} by task owner ${taskOwner.nickname}`);
  } catch (error) {
    log(`Error rejecting reaction proof: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при отклонении доказательства.');
  }
}

async function submitAppeal(chatId: number, user: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof || proof.userId !== user.id) {
      await bot.sendMessage(chatId, 'Доказательство не найдено или у вас нет прав на апелляцию.');
      return;
    }

    if (proof.status !== 'rejected') {
      await bot.sendMessage(chatId, 'Апелляция возможна только для отклоненных доказательств.');
      return;
    }

    // Update proof status to appealed
    await storage.updateReactionProof(proofId, {
      status: 'appealed',
      appealedAt: new Date().toISOString()
    });

    await bot.sendMessage(chatId,
      `📝 Апелляция подана!

Ваше доказательство отправлено на рассмотрение администратору.

⏳ Ожидайте результата рассмотрения.`
    );

    // Notify admin
    await notifyAdminAboutAppeal(user, proofId);

    log(`Appeal submitted: ${proofId} by user ${user.nickname}`);
  } catch (error) {
    log(`Error submitting appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при подаче апелляции.');
  }
}

async function adminApproveAppeal(chatId: number, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'appeal_approved' });

    // Award compensation of 1000 hamsters
    await storage.addHamsters(proof.userId, 1000);

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `✅ Ваша апелляция одобрена администратором!\n\n` +
        `Получена компенсация: 1000 хамяфков\n\n` +
        `Спасибо за терпение!`
      );
    }

    await bot.sendMessage(chatId, '✅ Апелляция одобрена! Пользователь получил компенсацию 1000 хамяфков.');

    log(`Appeal approved by admin: ${proofId}, compensation: 1000 hamsters`);
  } catch (error) {
    log(`Error approving appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при одобрении апелляции.');
  }
}

async function adminRejectAppeal(chatId: number, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    if (!proof) {
      await bot.sendMessage(chatId, 'Доказательство не найдено.');
      return;
    }

    // Update proof status
    await storage.updateReactionProof(proofId, { status: 'appeal_rejected' });

    // Notify user
    const proofUser = await storage.getBotUser(proof.userId);
    if (proofUser) {
      await bot.sendMessage(proofUser.telegramId,
        `❌ Ваша апелляция отклонена администратором.

К сожалению, задание признано невыполненным.`
      );
    }

    await bot.sendMessage(chatId, '❌ Апелляция отклонена. Пользователь уведомлен.');

    log(`Appeal rejected by admin: ${proofId}`);
  } catch (error) {
    log(`Error rejecting appeal: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при отклонении апелляции.');
  }
}

// Notification functions
async function notifyTaskOwnerForReactionReview(user: BotUser, taskId: string, photoFileId: string, proofId: string) {
  try {
    const task = await storage.getReactionTask(taskId);
    if (!task) return;

    const taskOwner = await storage.getBotUser(task.creatorId);
    if (!taskOwner) return;

    const reviewText = `📋 Новое доказательство реакции!

👤 От пользователя: ${user.nickname}
💰 Награда: ${task.pricePerReaction} хамяфков

Проверьте доказательство и примите решение:`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '✅ Одобрить', callback_data: `approve_proof_${proofId}` }],
        [{ text: '❌ Отклонить', callback_data: `reject_proof_${proofId}` }]
      ]
    };

    await bot.sendPhoto(taskOwner.telegramId, photoFileId, {
      caption: reviewText,
      reply_markup: keyboard
    });

    log(`Task owner notified for reaction review: ${taskOwner.nickname} for proof ${proofId}`);
  } catch (error) {
    log(`Error notifying task owner: ${error}`);
  }
}

async function notifyAdminAboutAppeal(user: BotUser, proofId: string) {
  try {
    const proof = await storage.getReactionProof(proofId);
    const task = await storage.getReactionTask(proof.taskId);

    const adminMessage = `📝 Новая апелляция!

👤 Пользователь: ${user.nickname} (${user.telegramId})
💰 Задание: ${task?.pricePerReaction || 600} хамяфков
📅 Дата: ${new Date().toLocaleString('ru-RU')}

Доказательство пользователя было отклонено владельцем задания.
Требуется рассмотрение администратором.

Используйте /admin_menu для просмотра всех апелляций.`;

    await notifyAllAdmins(adminMessage);
    log(`Admin notified about appeal: ${proofId} from user ${user.nickname}`);
  } catch (error) {
    log(`Error notifying admin about appeal: ${error}`);
  }
}

// Auto-compensation system
async function scheduleAutoCompensation(proofId: string, userId: string, amount: number) {
  // Store auto-compensation data
  const autoCompensation = {
    proofId,
    userId,
    amount: amount.toString(),
    scheduledFor: new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString(), // 24 hours from now
    processed: false,
    createdAt: new Date().toISOString()
  };

  await storage.createAutoCompensation(autoCompensation);
  log(`Auto-compensation scheduled for proof ${proofId} in 24 hours: ${amount} hamsters`);
}

// Check for auto-compensations (run every hour)
async function checkAutoCompensations() {
  try {
    const pendingCompensations = await storage.getPendingAutoCompensations();

    for (const compensation of pendingCompensations) {
      const scheduledDate = new Date(compensation.scheduledFor);
      const now = new Date();

      if (now >= scheduledDate) {
        // Check if proof is still pending (not reviewed)
        const proof = await storage.getReactionProof(compensation.proofId);

        if (proof && proof.status === 'pending') {
          // Apply auto-compensation
          await storage.addHamsters(compensation.userId, parseInt(compensation.amount));

          // Mark as processed
          await storage.updateAutoCompensation(compensation.id, { processed: true });

          // Update proof status
          await storage.updateReactionProof(compensation.proofId, { status: 'auto_compensated' });

          // Notify user
          const user = await storage.getBotUser(compensation.userId);
          if (user) {
            await bot.sendMessage(user.telegramId,
              `⏰ Автоматическая компенсация!

Владелец задания не рассмотрел ваше доказательство в течение 24 часов.

Получена компенсация: ${compensation.amount} хамяфков

Спасибо за терпение!`
            );
          }

          log(`Auto-compensation applied: ${compensation.amount} hamsters to user ${compensation.userId}`);
        } else {
          // Proof was reviewed, mark compensation as processed
          await storage.updateAutoCompensation(compensation.id, { processed: true });
        }
      }
    }
  } catch (error) {
    log(`Error checking auto-compensations: ${error}`);
  }
}



// Start auto-compensation checking (run every hour)
setInterval(checkAutoCompensations, 60 * 60 * 1000); // Check every hour



// Start penalty checking (run every 3 seconds)
setInterval(checkPendingPenalties, 3 * 1000); // Check every 3 seconds

// Creator management functions
async function handleHideCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) return;

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может скрыть создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to hide creator
    await storage.updateChatSettings(chatId, { creatorHidden: true, fakeCreatorId: null });

    await bot.sendMessage(chatId, 'Создатель скрыт и не будет отображаться в списке администраторов.', {
      reply_to_message_id: msg.message_id
    });

    log(`Creator hidden in chat ${chatId} by ${userId}`);
  } catch (error: any) {
    log(`Error hiding creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при скрытии создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleShowCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const userId = msg.from?.id.toString();

    if (!userId) return;

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может показать создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to show creator
    await storage.updateChatSettings(chatId, { creatorHidden: false, fakeCreatorId: null });

    await bot.sendMessage(chatId, 'Создатель теперь отображается в списке администраторов.', {
      reply_to_message_id: msg.message_id
    });

    log(`Creator shown in chat ${chatId} by ${userId}`);
  } catch (error: any) {
    log(`Error showing creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при отображении создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleFakeCreator(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!ownerId || !targetUserId || ownerId === targetUserId) {
      return;
    }

    // Check if user is chat owner
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначить фейкового создателя!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Update chat settings to set fake creator
    await storage.updateChatSettings(chatId, { 
      creatorHidden: false, 
      fakeCreatorId: targetUserId 
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const ownerUser = await storage.getBotUserByTelegramId(ownerId);
    const ownerName = ownerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `${targetUsername} назначен фейковым создателем чата\n` +
      `Теперь будет отображаться как создатель в команде "х кто админ"\n` +
      `Назначил: ${ownerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`Fake creator set: ${targetUserId} in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error setting fake creator: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении фейкового создателя.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleBanCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has ban permission through custom role
    const isOwner = await checkChatOwner(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'ban');

    if (!isOwner && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Ban user from chat
    try {
      await bot.banChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} banned from chat ${chatId} by ${moderatorId}`);
    } catch (error) {
      log(`Could not ban user ${targetUserId}: ${error}`);
      await bot.sendMessage(chatId, 'Ошибка при бане пользователя. Проверьте права бота.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} заблокирован в чате\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} banned in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling ban command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды бана.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleUnbanCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has ban permission through custom role
    const isOwner = await checkChatOwner(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'ban');

    if (!isOwner && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Unban user from chat
    try {
      await bot.unbanChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} unbanned from chat ${chatId} by ${moderatorId}`);
    } catch (error) {
      log(`Could not unban user ${targetUserId}: ${error}`);
      await bot.sendMessage(chatId, 'Ошибка при разбане пользователя. Возможно, пользователь не был забанен.', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} разблокирован в чате\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} unbanned in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling unban command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды разбана.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleCreateCustomRole(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can create custom roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может создавать пользовательские роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х создать модер
    const roleMatch = text.match(/^х\s+создать\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х создать [название роли]\n\nПример: х создать модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role with this name already exists
    const existingRole = await storage.getCustomRoleByName(chatId, roleName);
    if (existingRole) {
      await bot.sendMessage(chatId, `Роль "${roleName}" уже существует в этом чате!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Create the custom role with empty permissions initially
    const role = await storage.createCustomRole({
      chatId: chatId,
      name: roleName,
      displayName: roleName,
      permissions: JSON.stringify([]), // Start with no permissions
      createdBy: ownerId
    });

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Настроить роль 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `✅ Роль "${roleName}" создана!\n\n` +
      `Нажмите кнопку ниже для настройки прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Custom role "${roleName}" created in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error creating custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при создании роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAssignCustomRole(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const assignerId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();
    const text = msg.text || '';

    if (!assignerId || !targetUserId || assignerId === targetUserId) {
      return;
    }

    // Check if user is chat owner (only owner can assign custom roles)
    const isOwner = await checkChatOwner(chatId, assignerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может назначать пользовательские роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х назначить модер
    const roleMatch = text.match(/^х\s+назначить\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х назначить [название роли]\n\nПример: х назначить модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Check if user already has this role
    const hasRole = await storage.hasRole(chatId, targetUserId, roleName);
    if (hasRole) {
      await bot.sendMessage(chatId, `Пользователь уже имеет роль "${roleName}"!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Assign role to user
    await storage.assignRole({
      chatId: chatId,
      userId: targetUserId,
      roleId: role.id,
      assignedBy: assignerId
    });

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const assignerUser = await storage.getBotUserByTelegramId(assignerId);
    const assignerName = assignerUser?.nickname || msg.from?.first_name || 'Владелец';

    await bot.sendMessage(chatId, 
      `✅ ${targetUsername} назначен на роль "${role.displayName}"\n` +
      `Теперь может использовать команды этой роли\n` +
      `Назначил: ${assignerName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} assigned role "${roleName}" in chat ${chatId} by ${assignerId}`);
  } catch (error: any) {
    log(`Error assigning custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при назначении роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleConfigurationCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can configure roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х настроить роль модер
    const roleMatch = text.match(/^х\s+настроить\s+роль\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х настроить роль [название роли]\n\nПример: х настроить роль модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Настроить роль 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `🎯 Настройка роли "${role.displayName}"\n\n` +
      `Нажмите кнопку ниже для настройки прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Role configuration command used for role "${roleName}" in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling role configuration command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при настройке роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleSettingsCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can configure roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х настроить модер
    const roleMatch = text.match(/^х\s+настроить\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х настроить [название роли]\n\nПример: х настроить модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!\n\nИспользуйте команду "х создать ${roleName}" для создания роли.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Send inline button to redirect owner to bot for configuration
    const inlineKeyboard = {
      inline_keyboard: [[
        {
          text: 'Изменить настройки роли 🎯',
          url: `https://t.me/BPMclanWR_bot?start=configure_role_${role.id}`
        }
      ]]
    };

    await bot.sendMessage(chatId, 
      `🎯 Изменение настроек роли "${role.displayName}"\n\n` +
      `Нажмите кнопку ниже для изменения прав доступа:`, 
      {
        reply_to_message_id: msg.message_id,
        reply_markup: inlineKeyboard
      }
    );

    log(`Role settings command used for role "${roleName}" in chat ${chatId} by ${ownerId}`);
  } catch (error: any) {
    log(`Error handling role settings command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при изменении настроек роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleRoleDelete(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const ownerId = msg.from?.id.toString();
    const text = msg.text || '';

    if (!ownerId) {
      return;
    }

    // Check if user is chat owner (only owner can delete roles)
    const isOwner = await checkChatOwner(chatId, ownerId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может удалять роли!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Parse role name from command: х удалить роль модер
    const roleMatch = text.match(/^х\s+удалить\s+роль\s+(.+)$/i);
    if (!roleMatch) {
      await bot.sendMessage(chatId, 'Неверный формат команды!\n\nИспользуйте: х удалить роль [название роли]\n\nПример: х удалить роль модер', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const roleName = roleMatch[1].trim().toLowerCase();

    // Check if role exists
    const role = await storage.getCustomRoleByName(chatId, roleName);
    if (!role) {
      await bot.sendMessage(chatId, `Роль "${roleName}" не найдена в этом чате!`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Get role assignments count
    const assignments = await storage.getRoleAssignments(role.id);
    const assignmentsCount = assignments.length;

    // Delete the role
    const deleted = await storage.deleteCustomRole(role.id);

    if (deleted) {
      await bot.sendMessage(chatId, 
        `✅ Роль "${role.displayName}" успешно удалена!` +
        (assignmentsCount > 0 ? `\n\n📊 Было удалено ${assignmentsCount} назначений этой роли.` : ''), 
        {
          reply_to_message_id: msg.message_id
        }
      );

      log(`Custom role "${roleName}" deleted in chat ${chatId} by ${ownerId}, ${assignmentsCount} assignments removed`);
    } else {
      await bot.sendMessage(chatId, `❌ Ошибка при удалении роли "${roleName}".`, {
        reply_to_message_id: msg.message_id
      });
    }
  } catch (error: any) {
    log(`Error deleting custom role: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при удалении роли.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function toggleRolePermission(callbackQuery: any, chatId: number, userId: string, roleId: string, permission: string) {
  try {
    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Роль не найдена'});
      return;
    }

    // Check if user is the owner
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Только владелец чата может настраивать роли'});
      return;
    }

    // Toggle permission
    const permissions = JSON.parse(role.permissions || '[]');
    const permissionIndex = permissions.indexOf(permission);

    if (permissionIndex === -1) {
      permissions.push(permission);
    } else {
      permissions.splice(permissionIndex, 1);
    }

    // Update role in storage
    await storage.updateCustomRole(roleId, {
      permissions: JSON.stringify(permissions)
    });

    // Update the inline keyboard
    const keyboard = {
      inline_keyboard: [
        [
          {
            text: permissions.includes('mute') ? '✅ Мут' : '❌ Мут',
            callback_data: `toggle_perm_${roleId}_mute`
          }
        ],
        [
          {
            text: permissions.includes('ban') ? '✅ Бан' : '❌ Бан',
            callback_data: `toggle_perm_${roleId}_ban`
          }
        ],
        [
          {
            text: permissions.includes('manage_ads') ? '✅ Управление рекламой' : '❌ Управление рекламой',
            callback_data: `toggle_perm_${roleId}_manage_ads`
          }
        ],
        [
          {
            text: '✅ Сохранить настройки',
            callback_data: `save_role_${roleId}`
          }
        ]
      ]
    };

    // Update the message
    await bot.editMessageReplyMarkup(keyboard, {
      chat_id: chatId,
      message_id: callbackQuery.message.message_id
    });

    await bot.answerCallbackQuery(callbackQuery.id, {text: `Разрешение "${permission}" ${permissionIndex === -1 ? 'включено' : 'отключено'}`});

    log(`Permission ${permission} toggled for role ${roleId} by user ${userId}`);
  } catch (error: any) {
    log(`Error toggling role permission: ${error}`);
    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Произошла ошибка'});
  }
}

async function saveRoleConfiguration(callbackQuery: any, chatId: number, userId: string, roleId: string) {
  try {
    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Роль не найдена'});
      return;
    }

    // Check if user is the owner
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.answerCallbackQuery(callbackQuery.id, {text: 'Только владелец чата может настраивать роли'});
      return;
    }

    const permissions = JSON.parse(role.permissions || '[]');
    const permissionText = permissions.length > 0 
      ? permissions.map(p => {
          switch(p) {
            case 'mute': return 'Мут';
            case 'ban': return 'Бан';
            case 'manage_ads': return 'Управление рекламой';
            default: return p;
          }
        }).join(', ')
      : 'Нет разрешений';

    await bot.sendMessage(chatId, 
      `✅ Настройки роли "${role.displayName}" сохранены!\n\n` +
      `Разрешения: ${permissionText}\n\n` +
      `Теперь вы можете назначать эту роль пользователям командой:\n` +
      `х назначить ${role.name} @пользователь`
    );

    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Настройки сохранены!'});

    log(`Role configuration saved for role ${roleId} by user ${userId}`);
  } catch (error: any) {
    log(`Error saving role configuration: ${error}`);
    await bot.answerCallbackQuery(callbackQuery.id, {text: 'Произошла ошибка при сохранении'});
  }
}

async function handleUnmuteCommand(msg: any) {
  try {
    const chatId = msg.chat.id.toString();
    const moderatorId = msg.from?.id.toString();
    const targetUserId = msg.reply_to_message?.from?.id.toString();

    if (!moderatorId || !targetUserId || moderatorId === targetUserId) {
      return;
    }

    // Check if user is chat owner OR has mute permission through custom role
    const hasModeratorRights = await checkModeratorRights(chatId, moderatorId);
    const hasRolePermission = await checkCustomRolePermission(chatId, moderatorId, 'mute');

    if (!hasModeratorRights && !hasRolePermission) {
      await bot.sendMessage(chatId, 'У вас нет прав для использования этой команды!', {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    // Deactivate mute if exists
    const activeMute = await storage.getActiveMute(chatId, targetUserId);
    if (activeMute) {
      await storage.deactivateMute(activeMute.id);
    }

    // Always try to restore full user permissions regardless of mute status
    let restored = false;

    // Method 1: Try ban and immediately unban to reset all restrictions
    try {
      await bot.banChatMember(chatId, parseInt(targetUserId));
      await new Promise(resolve => setTimeout(resolve, 1000)); // Wait 1 second
      await bot.unbanChatMember(chatId, parseInt(targetUserId));
      log(`User ${targetUserId} unmuted via ban/unban reset - all restrictions removed in chat ${chatId}`);
      restored = true;
    } catch (error) {
      log(`Ban/unban method failed: ${error}`);
    }

    // Method 2: If ban/unban failed, try restrict with all permissions enabled
    if (!restored) {
      try {
        await bot.restrictChatMember(chatId, parseInt(targetUserId), {
          permissions: {
            can_send_messages: true,
            can_send_media_messages: true,
            can_send_other_messages: true,
            can_add_web_page_previews: true,
            can_send_polls: true,
            can_invite_users: true,
            can_pin_messages: false,
            can_change_info: false
          }
        });
        log(`User ${targetUserId} unmuted via restrict - permissions restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Restrict method failed: ${error}`);
      }
    }

    // Method 3: Try to promote user (gives full member rights)
    if (!restored) {
      try {
        await bot.promoteChatMember(chatId, parseInt(targetUserId), {
          can_send_messages: true,
          can_send_media_messages: true,
          can_send_other_messages: true,
          can_add_web_page_previews: true,
          can_send_polls: true,
          can_invite_users: false,
          can_pin_messages: false,
          can_change_info: false,
          can_manage_topics: false
        });
        log(`User ${targetUserId} unmuted via promote - permissions fully restored in chat ${chatId}`);
        restored = true;
      } catch (error) {
        log(`Promote method failed: ${error}`);
      }
    }

    if (!restored) {
      log(`Could not restore user permissions for ${targetUserId} - all methods failed`);
      await bot.sendMessage(chatId, `Не удалось снять все ограничения с пользователя. Возможно, у бота недостаточно прав.`, {
        reply_to_message_id: msg.message_id
      });
      return;
    }

    const targetUsername = msg.reply_to_message.from?.first_name || msg.reply_to_message.from?.username || 'Пользователь';
    const moderatorUser = await storage.getBotUserByTelegramId(moderatorId);
    const moderatorName = moderatorUser?.nickname || msg.from?.first_name || 'Модератор';

    await bot.sendMessage(chatId, 
      `${targetUsername} размучен - все ограничения сняты\n` +
      `Модератор: ${moderatorName}`, 
      {
        reply_to_message_id: msg.message_id
      }
    );

    log(`User ${targetUserId} manually unmuted in chat ${chatId} by ${moderatorId}`);
  } catch (error: any) {
    log(`Error handling unmute command: ${error}`);
    await bot.sendMessage(msg.chat.id, 'Произошла ошибка при выполнении команды снятия мута.', {
      reply_to_message_id: msg.message_id
    });
  }
}

// Anti-spam moderation functions
async function handleAntiSpamToggle(msg: any, enabled: boolean) {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id.toString();

  try {
    // Check if user is bot admin (can manage any chat)
    const isBotAdmin = userId === '7799297944'; // Admin telegram ID

    log(`Anti-spam toggle: User ${userId}, isBotAdmin: ${isBotAdmin}`);

    if (!isBotAdmin) {
      // If not bot admin, check if user is chat owner OR has manage_ads permission
      const hasRolePermission = await checkCustomRolePermission(chatId, userId, 'manage_ads');
      const isOwner = await checkChatOwner(chatId, userId);

      if (!hasRolePermission && !isOwner) {
        await bot.sendMessage(chatId, 'У вас нет прав для управления настройками рекламы.', {
          reply_to_message_id: msg.message_id
        });
        return;
      }
    }

    // Get or create chat record
    let chat = await storage.getChat(chatId);
    if (!chat) {
      chat = await storage.createChat({
        telegramChatId: chatId,
        chatTitle: msg.chat.title || null,
        chatType: msg.chat.type,
        antiSpamEnabled: enabled
      });
    } else {
      await storage.updateChat(chatId, { antiSpamEnabled: enabled });
    }

    const statusText = enabled ? 'включена - ссылки удаляются' : 'отключена - ссылки разрешены всем';
    const userRole = userId === '7799297944' ? '(админ бота)' : '(владелец чата)';
    await bot.sendMessage(chatId, `✅ Модерация рекламы ${statusText} ${userRole}.`, {
      reply_to_message_id: msg.message_id
    });

    log(`Anti-spam toggled in chat ${chatId}: ${enabled} by user ${userId}`);
  } catch (error) {
    log(`Error toggling anti-spam: ${error}`);
    await bot.sendMessage(chatId, 'Ошибка при изменении настроек модерации.', {
      reply_to_message_id: msg.message_id
    });
  }
}

async function handleAntiSpamModeration(msg: any) {
  const chatId = msg.chat.id.toString();
  const userId = msg.from.id.toString();
  const text = msg.text || '';

  try {
    // Get chat settings
    const chat = await storage.getChat(chatId);

    // If no chat record or anti-spam is disabled, skip moderation
    if (!chat || !chat.antiSpamEnabled) {
      return;
    }

    // Check if user is admin or owner (they are exempt from moderation)
    const chatMember = await bot.getChatMember(chatId, parseInt(userId));
    if (chatMember.status === 'creator' || chatMember.status === 'administrator') {
      return;
    }

    // Check for visible links and spam patterns in text
    const linkPatterns = [
      /https?:\/\/[^\s]+/gi,
      /t\.me\/[^\s]+/gi,
      /@[a-zA-Z0-9_]+/gi,
      /телеграм\s*канал/gi,
      /подписывайтесь/gi,
      /переходите\s*по\s*ссылке/gi,
      /реклама/gi,
      /продаю/gi,
      /покупаю/gi,
      /заработок/gi
    ];

    let containsSpam = linkPatterns.some(pattern => pattern.test(text.toLowerCase()));

    // Check for hidden inline links in message entities
    if (msg.entities && msg.entities.length > 0) {
      for (const entity of msg.entities) {
        // Check for text_link entities (hidden inline links)
        if (entity.type === 'text_link' && entity.url) {
          containsSpam = true;
          log(`Hidden inline link detected: ${entity.url}`);
          break;
        }

        // Check for URL entities
        if (entity.type === 'url') {
          containsSpam = true;
          break;
        }

        // Check for mention entities
        if (entity.type === 'mention') {
          containsSpam = true;
          break;
        }
      }
    }

    if (containsSpam) {
      // Delete the message
      await bot.deleteMessage(chatId, msg.message_id);

      // Send warning message (will auto-delete after 10 seconds)
      try {
        const username = msg.from.username ? `@${msg.from.username}` : msg.from.first_name;
        const warningMsg = await bot.sendMessage(chatId, 
          `${username} в этом чате нельзя скидывать ссылки`
        );

        // Delete warning message after 10 seconds
        setTimeout(async () => {
          try {
            await bot.deleteMessage(chatId, warningMsg.message_id);
          } catch (error) {
            // Ignore if message is already deleted
          }
        }, 10000);
      } catch (error) {
        // Don't try to reply to deleted message
        log(`Warning message not sent (original message already deleted): ${error}`);
      }

      log(`Spam message deleted in chat ${chatId} from user ${userId}: ${text.substring(0, 50)}... (entities: ${msg.entities?.length || 0})`);
    }
  } catch (error) {
    log(`Error in anti-spam moderation: ${error}`);
  }
}

// Commands list function
async function showCommands(chatId: number, user: BotUser) {
  const commandsText = `📋 Команды бота

🏠 Основные команды:
• /start - Запуск бота
• /menu - Главное меню

💰 Команды в чатах:
• х - Проверить баланс
• х [сумма] (в ответ на сообщение) - Перевести хамяфки
• х к [сумма] - Поставить на красное в рулетке
• х ч [сумма] - Поставить на черное в рулетке  
• х го - Запустить рулетку

🛡️ Модерация (владельцы чатов и админы):
• х отключить рекламу - Удалять все ссылки (кроме админов)
• х включить рекламу - Разрешить всем отправлять ссылки
• х мут [время] [причина] (в ответ) - Заглушить пользователя
• х снять мут (в ответ) - Снять мут с пользователя
•х размут (в ответ) - Снять мут с пользователя
• х бан (в ответ) - Заблокировать пользователя в чате (только владелец)
• х розбан / х разбан (в ответ) - Разблокировать пользователя в чате (только владелец)
• х назначить админа (в ответ) - Назначить администратора (только владелец)
• х снять админа (в ответ) - Снять администратора (только владелец)
• х кто админ - Показать список администраторов чата
• х кто я - Показать информацию о себе и своей роли в чате

🎯 Пользовательские роли (только владелец):
• х создать [название] - Создать пользовательскую роль
• х настроить роль [название] - Настроить права доступа роли
• х назначить [роль] (в ответ) - Назначить роль пользователю
• х удалить роль [название] - Удалить пользовательскую роль

👑 Управление создателем (только владелец):
• х скрыть создателя - Скрыть создателя из списка админов
• х показать создателя - Показать создателя в списке админов
• х фейк создатель (в ответ) - Назначить пользователя фейковым создателем

💰 Покупка армии хамяков:
• купить [количество] - Покупка армии хамяков для клана

ℹ️ Примечания:
• Рулетка работает только в групповых чатах
• Переводы работают только при ответе на сообщение
• Модерация удаляет ссылки и рекламу от обычных пользователей
• Владельцы, администраторы чатов и админ бота освобождены от модерации
• Мут блокирует все сообщения пользователя и удаляет их автоматически
• Мут автоматически снимается по истечении времени
• Команды "х снять мут" и "х размут" позволяют снять мут досрочно
• Бан полностью исключает пользователя из чата (только владелец)
• Разбан возможен только для владельца чата
• Примеры времени для мута: "30 минут", "2 часа", "1 день", "1 неделя"`;

  await bot.sendMessage(chatId, commandsText);
}

async function showSupportContact(chatId: number) {
  const supportText = `📞 Техническая поддержка

Если у вас возникли вопросы или проблемы с ботом, обратитесь к администратору:

👤 @tg_sendo

Мы поможем вам решить любые вопросы!`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '👤 Связаться с поддержкой', url: 'https://t.me/tg_sendo' }],
      [{ text: 'Назад к дополнительным настройкам', callback_data: 'additional_menu' }]
    ]
  };

  await bot.sendMessage(chatId, supportText, { reply_markup: keyboard });
}

// Clan system functions
async function showClanMenu(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (userClan) {
      // Пользователь уже в клане
      const menuText = `Система кланов

Вы состоите в клане "${userClan.name}"`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '🏰 Мой клан', callback_data: 'my_clan' }],
          [{ text: '📊 Статистика кланов', callback_data: 'clan_stats' }],
          [{ text: '🛒 Клановый магазин', callback_data: 'clan_shop' }],
          [{ text: '↩️ Назад в главное меню', callback_data: 'back_to_main' }]
        ]
      };

      await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
    } else {
      // Пользователь не в клане
      const menuText = `Система кланов

Выберите что вам нужно:`;

      const keyboard = {
        inline_keyboard: [
          [{ text: '➕ Создать клан', callback_data: 'create_clan' }],
          [{ text: '🔍 Присоединиться к клану', callback_data: 'join_clan' }],
          [{ text: '📊 Статистика кланов', callback_data: 'clan_stats' }],
          [{ text: '🛒 Клановый магазин', callback_data: 'clan_shop' }],
          [{ text: '↩️ Назад в главное меню', callback_data: 'back_to_main' }]
        ]
      };

      await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan menu: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке меню кланов.');
  }
}

async function startClanCreation(chatId: number, user: BotUser) {
  try {
    const userBalance = parseInt(user.hamsters || '0');
    const clanCost = 100000; // 100к хамяфков

    if (userBalance < clanCost) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств для создания клана!\n\n` +
        `Требуется: ${clanCost} хамяфков\n` +
        `Ваш баланс: ${userBalance} хамяфков\n` +
        `Не хватает: ${clanCost - userBalance} хамяфков`
      );
      return;
    }

    await storage.updateBotUser(user.id, {
      registrationStep: 'creating_clan_name'
    });

    await bot.sendMessage(chatId, 
      `Создание клана\n\n` +
      `Стоимость создания: ${clanCost} хамяфков\n\n` +
      `Придумайте название для вашего клана:\n` +
      `• Минимум 3 символа\n` +
      `• Максимум 30 символов\n` +
      `• Русские/английские буквы, цифры и пробелы`
    );
  } catch (error) {
    log(`Error starting clan creation: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании клана.');
  }
}

async function handleClanNameInput(chatId: number, user: BotUser, name: string) {
  try {
    // Валидация названия клана
    if (name.length < 3) {
      await bot.sendMessage(chatId, 'Название клана должно содержать минимум 3 символа. Попробуйте еще раз:');
      return;
    }

    if (name.length > 30) {
      await bot.sendMessage(chatId, 'Название клана не должно превышать 30 символов. Попробуйте еще раз:');
      return;
    }

    if (!/^[a-zA-Zа-яА-Я0-9\s]+$/.test(name)) {
      await bot.sendMessage(chatId, 'Название клана может содержать только русские, латинские буквы, цифры и пробелы. Попробуйте еще раз:');
      return;
    }

    // Проверяем уникальность названия
    const existingClan = await storage.getClanByName(name);
    if (existingClan) {
      await bot.sendMessage(chatId, 'Клан с таким названием уже существует. Выберите другое название:');
      return;
    }

    const clanCost = 100000;
    const userBalance = parseInt(user.hamsters || '0');

    if (userBalance < clanCost) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания клана.');
      await showClanMenu(chatId, user);
      return;
    }

    // Списываем средства
    await storage.addHamsters(user.id, -clanCost);

    // Создаем клан
    const newClan = await storage.createClan({
      name: name,
      ownerId: user.id,
      treasury: '0',
      maxMembers: '10'
    });

    // Добавляем создателя в клан
    await storage.createClanMembership({
      clanId: newClan.id,
      userId: user.id
    });

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, {
      registrationStep: 'none'
    });

    const newBalance = userBalance - clanCost;

    await bot.sendMessage(chatId, 
      `Клан "${name}" успешно создан!\n\n` +
      `Владелец: ${user.nickname}\n` +
      `Участников: 1\n` +
      `Максимум участников: 10\n` +
      `Казна: 0 хамяфков` +
      `\nСписано с баланса: ${clanCost} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков`
    );

    // Показываем информацию о клане
    setTimeout(() => showMyClan(chatId, user), 2000);
  } catch (error) {
    log(`Error handling clan name input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании клана.');
  }
}

async function showJoinClanMenu(chatId: number, user: BotUser) {
  try {
    // Пока что простое сообщение - можно расширить позже
    await bot.sendMessage(chatId, 
      `Вступление в клан\n\n` +
      `Функция вступления в существующие кланы будет добавлена позже.\n` +
      `Пока что вы можете только создать свой клан.`
    );
  } catch (error) {
    log(`Error showing join clan menu: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

async function showMyClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      await showClanMenu(chatId, user);
      return;
    }

    const membersCount = await storage.getClanMembersCount(userClan.id);
    const isOwner = userClan.ownerId === user.id;
    const isDeputy = userClan.deputyId === user.id;
    const isAdmin = isOwner || isDeputy;

    const ownerUser = await storage.getBotUser(userClan.ownerId);
    const deputyUser = userClan.deputyId ? await storage.getBotUser(userClan.deputyId) : null;

    // Проверяем доступность кланового бонуса
    const clanBonusStatus = await getClanBonusStatus(user.telegramId);

    let clanText = `Клан "${userClan.name}"\n\n`;
    clanText += `Владелец: ${ownerUser?.nickname || 'Неизвестен'}\n`;
    if (deputyUser) {
      clanText += `Заместитель: ${deputyUser.nickname}\n`;
    }
    clanText += `Участников: ${membersCount}/${userClan.maxMembers}\n`;
    clanText += `Казна: ${userClan.treasury} хамяфков\n`;
    clanText += `🐹 Армия хамяков: ${userClan.armyHamsters || '0'}`;

    const buttons = [];

    // Кнопка кланового бонуса
    buttons.push([{
      text: clanBonusStatus.available ? 'Клановый бонус (1000)' : `Клановый бонус (${clanBonusStatus.timeLeft})`,
      callback_data: 'claim_clan_bonus'
    }]);

    // Кнопка пополнения казны
    buttons.push([{
      text: 'Пополнить казну',
      callback_data: 'add_to_treasury'
    }]);

    // Кнопка магазина клана
    buttons.push([{
      text: '🛒 Клановый магазин',
      callback_data: 'clan_shop'
    }]);

    // Админские кнопки (владелец и заместитель)
    if (isAdmin) {
      const pendingRequests = await storage.getClanJoinRequests(userClan.id);
      buttons.push([{
        text: pendingRequests.length > 0 ? `Запросы (${pendingRequests.length})` : 'Запросы',
        callback_data: `clan_requests_${userClan.id}`
      }]);

      // Удаление участника (владелец и заместитель)
      buttons.push([{
        text: 'Удалить участника',
        callback_data: `remove_member_${userClan.id}`
      }]);

      // Управление заместителем (только владелец)
      if (isOwner) {
        if (deputyUser) {
          buttons.push([{
            text: 'Снять заместителя',
            callback_data: `remove_deputy_${userClan.id}`
          }]);
        } else {
          buttons.push([{
            text: 'Назначить заместителя',
            callback_data: `set_deputy_${userClan.id}`
          }]);
        }

        buttons.push([{
          text: 'Удалить клан',
          callback_data: 'delete_clan'
        }]);
      } else if (isDeputy) {
        // Заместитель может выйти из клана
        buttons.push([{
          text: 'Выйти из клана',
          callback_data: 'leave_clan'
        }]);
      }
    } else {
      // Обычные участники могут выйти из клана
      buttons.push([{
        text: 'Выйти из клана',
        callback_data: 'leave_clan'
      }]);
    }

    buttons.push([{
      text: 'Назад к кланам',
      callback_data: 'back_to_clan'
    }]);

    const keyboard = { inline_keyboard: buttons };

    await bot.sendMessage(chatId, clanText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing my clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке информации о клане.');
  }
}

async function confirmDeleteClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan || userClan.ownerId !== user.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить этот клан.');
      return;
    }

    const confirmText = `Удаление клана\n\n` +
      `Вы уверены, что хотите удалить клан "${userClan.name}"?\n` +
      `Все данные клана будут безвозвратно утеряны.\n` +
      `Казна клана: ${userClan.treasury} хамяфков будет потеряна.`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, удалить', callback_data: 'confirm_delete_clan' },
          { text: 'Отменить', callback_data: 'cancel_delete_clan' }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error confirming clan deletion: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

async function deleteClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan || userClan.ownerId !== user.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить этот клан.');
      return;
    }

    // Удаляем клан
    const deleted = await storage.deleteClan(userClan.id);

    if (deleted) {
      await bot.sendMessage(chatId, `Клан "${userClan.name}" успешно удален.`);
      setTimeout(() => showClanMenu(chatId, user), 1000);
    } else {
      await bot.sendMessage(chatId, 'Произошла ошибка при удалении клана.');
    }
  } catch (error) {
    log(`Error deleting clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении клана.');
  }
}

// Функция для проверки доступности кланового бонуса
async function getClanBonusStatus(telegramId: string) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      return { available: false, timeLeft: 'Пользователь не найден' };
    }

    const lastClaim = user.lastClanBonusClaim ? parseInt(user.lastClanBonusClaim) : 0;
    const now = Date.now();
    const timeSinceLastClaim = now - lastClaim;
    const bonusCooldown = 12 * 60 * 60 * 1000; // 12 часов

    if (timeSinceLastClaim >= bonusCooldown) {
      return { available: true, timeLeft: '' };
    }

    const timeLeft = bonusCooldown - timeSinceLastClaim;
    const hoursLeft = Math.floor(timeLeft / (60 * 60 * 1000));
    const minutesLeft = Math.floor((timeLeft % (60 * 60 * 1000)) / (60 * 1000));

    return {
      available: false,
      timeLeft: `${hoursLeft}ч ${minutesLeft}м`
    };
  } catch (error) {
    log(`Error getting clan bonus status: ${error}`);
    return { available: false, timeLeft: 'Ошибка' };
  }
}

// Обработка получения кланового бонуса
async function handleClanBonusClaim(telegramId: string, chatId: number) {
  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) {
      await bot.sendMessage(chatId, 'Ошибка: пользователь не найден');
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      return;
    }

    const bonusStatus = await getClanBonusStatus(telegramId);

    if (!bonusStatus.available) {
      await bot.sendMessage(chatId,
        `Клановый бонус недоступен!\n\n` +
        `Осталось ждать: ${bonusStatus.timeLeft}\n` +
        `Следующий клановый бонус: 1000 хамяфков`
      );
      return;
    }

    const bonusAmount = 1000;
    const currentHamsters = parseInt(user.hamsters || '0');
    const newBalance = currentHamsters + bonusAmount;
    const now = Date.now();

    await storage.updateBotUser(user.id, {
      hamsters: newBalance.toString(),
      lastClanBonusClaim: now.toString()
    });

    // Сохраняем информацию о бонусе
    await storage.createClanBonus({
      clanId: userClan.id,
      userId: user.id,
      amount: bonusAmount.toString()
    });

    await bot.sendMessage(chatId,
      `Клановый бонус получен!\n\n` +
      `Получено: ${bonusAmount} хамяфков\n` +
      `Новый баланс: ${newBalance} хамяфков\n\n` +
      `Следующий клановый бонус через 12 часов!`
    );

    log(`User ${user.nickname} claimed clan bonus: ${bonusAmount} hamsters, new balance: ${newBalance}`);

  } catch (error) {
    log(`Error claiming clan bonus: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при получении кланового бонуса. Попробуйте позже.');
  }
}

// Начать поиск кланов
async function startClanSearch(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'searching_clans'
  });

  await bot.sendMessage(chatId, 
    `Поиск кланов\n\n` +
    `Введите название клана для поиска:\n` +
    `Или введите никнейм владельца клана\n\n` +
    `Примеры:\n` +
    `• Название: МегаКлан\n` +
    `• Владелец: @nickname`
  );
}

// Обработать ввод поиска клана
async function handleClanSearchInput(chatId: number, user: BotUser, searchText: string) {
  try {
    let foundClans = [];

    // Поиск по названию клана
    const clanByName = await storage.getClanByName(searchText);
    if (clanByName) {
      foundClans.push(clanByName);
    } else {
      // Поиск по никнейму владельца (убираем @ если есть)
      const nickname = searchText.startsWith('@') ? searchText.substring(1) : searchText;
      const ownerUser = await storage.getBotUserByNickname(nickname);
      if (ownerUser) {
        const ownerClan = await storage.getUserClan(ownerUser.id);
        if (ownerClan && ownerClan.ownerId === ownerUser.id) {
          foundClans.push(ownerClan);
        }
      }
    }

    // Сбрасываем шаг поиска
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    if (foundClans.length === 0) {
      await bot.sendMessage(chatId, 
        `Клан не найден!\n\n` +
        `Попробуйте другое название или никнейм владельца.`
      );
      setTimeout(() => showClanMenu(chatId, user), 1000);
      return;
    }

    const foundClan = foundClans[0];
    const ownerUser = await storage.getBotUser(foundClan.ownerId);
    const membersCount = await storage.getClanMembersCount(foundClan.id);
    const userClan = await storage.getUserClan(user.id);

    let resultText = `Найденный клан\n\n`;
    resultText += `Название: ${foundClan.name}\n`;
    resultText += `Владелец: ${ownerUser?.nickname || 'Неизвестен'}\n`;
    resultText += `Участников: ${membersCount}/${foundClan.maxMembers}\n`;
    resultText += `Казна: ${foundClan.treasury} хамяфков`;

    const buttons = [];

    // Если пользователь не в клане и клан не полный, показываем кнопку запроса
    if (!userClan && membersCount < parseInt(foundClan.maxMembers)) {
      buttons.push([{
        text: 'Отправить запрос на вступление',
        callback_data: `request_join_${foundClan.id}`
      }]);
    }

    buttons.push([{
      text: 'Назад к кланам',
      callback_data: 'back_to_clan'
    }]);

    const keyboard = { inline_keyboard: buttons };

    await bot.sendMessage(chatId, resultText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error handling clan search: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при поиске клана.');
  }
}

// Показать меню статистики кланов
async function showClanStatsMenu(chatId: number, user: BotUser) {
  const menuText = `Статистика кланов\n\n` +
    `Выберите тип статистики:`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'По казне (хамяфкам)', callback_data: 'clan_stats_treasury' }],
      [{ text: 'Армия хамяков (топ-100)', callback_data: 'clan_stats_army' }],
      [{ text: 'Назад к кланам', callback_data: 'back_to_clan' }]
    ]
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

// Показать статистику кланов по казне
async function showClanStatsByTreasury(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getAllClans();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет созданных кланов.');
      return;
    }

    // Сортируем по казне (от большей к меньшей)
    const sortedClans = allClans.sort((a, b) => 
      parseInt(b.treasury || '0') - parseInt(a.treasury || '0')
    );

    let statsText = `Топ 100 кланов по казне\n\n`;

    // Показываем до 100 кланов
    for (let i = 0; i < Math.min(100, sortedClans.length); i++) {
      const clan = sortedClans[i];
      const membersCount = await storage.getClanMembersCount(clan.id);
      const owner = await storage.getBotUser(clan.ownerId);

      statsText += `${i + 1}. ${clan.name} - ${clan.treasury} хамяфков\n`;
    }

    // Если статистика слишком длинная, разбиваем на части
    if (statsText.length > 4000) {
      // Отправляем первую часть
      const firstPart = statsText.substring(0, 4000);
      const lastNewline = firstPart.lastIndexOf('\n');
      const firstMessage = firstPart.substring(0, lastNewline);

      await bot.sendMessage(chatId, firstMessage);

      // Отправляем остальную часть
      const remainingText = statsText.substring(lastNewline + 1);
      if (remainingText.length > 0) {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, remainingText, { reply_markup: keyboard });
      } else {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, 'Статистика завершена.', { reply_markup: keyboard });
      }
    } else {
      const keyboard = {
        inline_keyboard: [
          [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
        ]
      };
      await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan treasury stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики.');
  }
}

// Показать статистику кланов по армии хамяков
async function showClanStatsByArmy(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getClansByArmyHamsters();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет кланов с армией хамяков.');
      return;
    }

    // Сортируем по армии хамяков (от большей к меньшей)
    // const sortedClans = allClans.sort((a, b) => 
    //   parseInt(b.armyHamsters || '0') - parseInt(a.armyHamsters || '0')
    // );

    let statsText = `🐹 АРМИЯ ХАМЯКОВ - ТОП 100\n\n`;

    // Показываем до 100 кланов
    for (let i = 0; i < Math.min(100, allClans.length); i++) {
      const clan = allClans[i];
      const position = i + 1;
      const armySize = parseInt(clan.armyHamsters || '0');

      if (armySize > 0) {
        const trophy = position === 1 ? '🥇' : position === 2 ? '🥈' : position === 3 ? '🥉' : `${position}.`;
        statsText += `${trophy} ${clan.name} - ${armySize} хамяков\n`;
      }
    }

    if (statsText === `🐹 АРМИЯ ХАМЯКОВ - ТОП 100\n\n`) {
      statsText += 'Пока ни один клан не купил армию хамяков.\n\nБудьте первыми! Купите хамяков в клановом магазине.';
    }

    // Если статистика слишком длинная, разбиваем на части
    if (statsText.length > 4000) {
      const firstPart = statsText.substring(0, 4000);
      const lastNewline = firstPart.lastIndexOf('\n');
      const firstMessage = firstPart.substring(0, lastNewline);

      await bot.sendMessage(chatId, firstMessage);

      const remainingText = statsText.substring(lastNewline + 1);
      if (remainingText.length > 0) {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, remainingText, { reply_markup: keyboard });
      } else {
        const keyboard = {
          inline_keyboard: [
            [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
          ]
        };
        await bot.sendMessage(chatId, 'Статистика завершена.', { reply_markup: keyboard });
      }
    } else {
      const keyboard = {
        inline_keyboard: [
          [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
        ]
      };
      await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
    }
  } catch (error) {
    log(`Error showing clan army stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики армии хамяков.');
  }
}

// Показать статистику кланов по участникам
async function showClanStatsByMembers(chatId: number, user: BotUser) {
  try {
    const allClans = await storage.getAllClans();

    if (allClans.length === 0) {
      await bot.sendMessage(chatId, 'Пока нет созданных кланов.');
      return;
    }

    // Получаем количество участников для каждого клана и сортируем
    const clansWithMembers = [];
    for (const clan of allClans) {
      const membersCount = await storage.getClanMembersCount(clan.id);
      clansWithMembers.push({ ...clan, membersCount });
    }

    const sortedClans = clansWithMembers.sort((a, b) => b.membersCount - a.membersCount);

    let statsText = `👥 Топ кланов по участникам\n\n`;

    for (let i = 0; i < Math.min(10, sortedClans.length); i++) {
      const clan = sortedClans[i];
      const owner = await storage.getBotUser(clan.ownerId);

      const position = i + 1;
      const trophy = position === 1 ? '🥇' : position === 2 ? '🥈' : position === 3 ? '🥉' : `${position}.`;

      statsText += `${trophy} ${clan.name}\n`;
      statsText += `   👥 Участников: ${clan.membersCount}/${clan.maxMembers}\n`;
      statsText += `   👑 Владелец: ${owner?.nickname || 'Неизвестен'}\n`;
      statsText += `   💰 Казна: ${clan.treasury} хамяфков\n\n`;
    }

    const keyboard = {
      inline_keyboard: [
        [{ text: 'Назад к статистике', callback_data: 'clan_stats' }]
      ]
    };

    await bot.sendMessage(chatId, statsText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan members stats: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке статистики.');
  }
}

// Добавить обработку пополнения казны
async function handleAddToTreasury(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'adding_to_treasury'
  });

  await bot.sendMessage(chatId, 
    `Пополнение казны клана\n\n` +
    `Введите сумму хамяфков для пополнения казны:\n` +
    `Минимум: 10 хамяфков`
  );
}

// Показать магазин клана
async function showClanShop(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      await showClanMenu(chatId, user);
      return;
    }

    const isOwner = userClan.ownerId === user.id;
    const isDeputy = userClan.deputyId === user.id;
    const isAdmin = isOwner || isDeputy;

    if (!isAdmin) {
      await bot.sendMessage(chatId, 'Только владелец или заместитель клана может покупать армию хамяков.');
      await showMyClan(chatId, user);
      return;
    }

    const shopText = `🛒 Клановый магазин\n\n` +
                    `⚔️ Армия хамяков\n` +
                    `Цена: 10 хамяфков за 1 боевого хамяка\n\n` +
                    `💰 Казна клана: ${userClan.treasury || '0'} хамяфков\n` +
                    `⚔️ Армия: ${userClan.armyHamsters || '0'} хамяков\n\n` +
                    `Чтобы купить армию хамяков, напишите:\n` +
                    `купить [количество]\n\n` +
                    `Пример: купить 5`;

    const keyboard = {
      inline_keyboard: [
        [{ text: '↩️ Назад к клану', callback_data: 'my_clan' }]
      ]
    };

    await bot.sendMessage(chatId, shopText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan shop: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при показе кланового магазина.');
  }
}

// Начать покупку армии хамяков
async function startBuyArmyHamsters(chatId: number, user: BotUser) {
  await storage.updateBotUser(user.id, {
    registrationStep: 'buying_army_hamsters'
  });

  await bot.sendMessage(chatId, 
    `🐹 Покупка армии хамяков\n\n` +
    `Введите количество хамяков для армии, которых хотите купить:\n\n` +
    `💰 Цена: 10 хамяфков = 1 хамяк армии\n` +
    `Минимум: 1 хамяк армии (10 хамяфков)\n\n` +
    `Пример: Чтобы купить 100 хамяков для армии, напишите "100"`
  );
}

async function handleTreasuryInput(chatId: number, user: BotUser, amountText: string) {
  try {
    const amount = parseInt(amountText);

    if (isNaN(amount) || amount < 10) {
      await bot.sendMessage(chatId, 'Неверная сумма! Введите число больше или равное 10:');
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    if (userBalance < amount) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств!\n\n` +
        `Требуется: ${amount} хамяфков\n` +
        `Ваш баланс: ${userBalance} хамяфков`
      );
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    // Списываем с баланса пользователя
    await storage.addHamsters(user.id, -amount);

    // Добавляем в казну клана
    await storage.addToTreasury(userClan.id, amount);

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const newBalance = userBalance - amount;
    const newTreasury = parseInt(userClan.treasury || '0') + amount;

    await bot.sendMessage(chatId, 
      `Казна пополнена!\n\n` +
      `Внесено: ${amount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n` +
      `Казна клана: ${newTreasury} хамяфков`
    );

    // Показываем обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, user), 1500);
  } catch (error) {
    log(`Error handling treasury input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при пополнении казны.');
  }
}

// Обработать покупку армии хамяков
async function handleArmyHamstersInput(chatId: number, user: BotUser, amountText: string) {
  try {
    const armyAmount = parseInt(amountText);

    if (isNaN(armyAmount) || armyAmount < 1) {
      await bot.sendMessage(chatId, 'Неверное количество! Введите число больше или равное 1:');
      return;
    }

    const totalCost = armyAmount * 10; // 1 хамяк армии = 10 хамяфков
    const userBalance = parseInt(user.hamsters || '0');

    if (userBalance < totalCost) {
      await bot.sendMessage(chatId, 
        `Недостаточно средств!\n\n` +
        `Требуется: ${totalCost} хамяфков (${armyAmount} хамяков армии × 10)\n` +
        `Ваш баланс: ${userBalance} хамяфков\n` +
        `Не хватает: ${totalCost - userBalance} хамяфков`
      );
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане!');
      await storage.updateBotUser(user.id, { registrationStep: 'none' });
      return;
    }

    // Списываем с баланса пользователя
    await storage.addHamsters(user.id, -totalCost);

    // Добавляем хамяков в армию клана
    await storage.addArmyHamsters(userClan.id, armyAmount);

    // Сбрасываем шаг регистрации
    await storage.updateBotUser(user.id, { registrationStep: 'none' });

    const newBalance = userBalance - totalCost;
    const newArmySize = parseInt(userClan.armyHamsters || '0') + armyAmount;

    await bot.sendMessage(chatId, 
      `🐹 АРМИЯ ХАМЯКОВ ПОПОЛНЕНА!\n\n` +
      `Куплено: ${armyAmount} хамяков для армии\n` +
      `Потрачено: ${totalCost} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `⚔️ Размер армии клана: ${newArmySize} хамяков\n\n` +
      `Ваш клан поднялся в рейтинге "Армия хамяков"!`
    );

    // Показываем обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, user), 2000);
  } catch (error) {
    log(`Error handling army hamsters input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при покупке армии хамяков.');
  }
}

// Запрос на вступление в клан
async function requestJoinClan(chatId: number, user: BotUser, clanId: string) {
  try {
    const targetClan = await storage.getClan(clanId);
    if (!targetClan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const userClan = await storage.getUserClan(user.id);
    if (userClan) {
      await bot.sendMessage(chatId, 'Вы уже состоите в клане! Сначала покиньте текущий клан.');
      return;
    }

    const membersCount = await storage.getClanMembersCount(clanId);
    if (membersCount >= parseInt(targetClan.maxMembers)) {
      await bot.sendMessage(chatId, 'В клане нет свободных мест.');
      return;
    }

    // Проверяем, не отправлял ли пользователь уже запрос
    const existingRequest = await storage.getUserClanJoinRequest(user.id, clanId);
    if (existingRequest) {
      await bot.sendMessage(chatId, 'Вы уже отправили запрос в этот клан. Ожидайте ответа.');
      return;
    }

    // Создаем запрос на вступление
    const joinRequest = await storage.createClanJoinRequest({
      clanId: clanId,
      userId: user.id
    });

    const clanOwner = await storage.getBotUser(targetClan.ownerId);
    if (!clanOwner) {
      await bot.sendMessage(chatId, 'Владелец клана не найден.');
      return;
    }

    // Отправляем уведомление владельцу и заместителю
    const requestText = `Запрос на вступление в клан!\n\n` +
      `Клан: ${targetClan.name}\n` +
      `От пользователя: ${user.nickname}\n` +
      `ID: ${user.telegramId}\n` +
      `Баланс: ${user.hamsters} хамяфков\n\n` +
      `Принять этого пользователя в клан?`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Принять', callback_data: `accept_join_req_${joinRequest.id}` },
          { text: 'Отклонить', callback_data: `reject_join_req_${joinRequest.id}` }
        ]
      ]
    };

    // Уведомляем владельца
    try {
      await bot.sendMessage(parseInt(clanOwner.telegramId), requestText, { reply_markup: keyboard });
    } catch (error) {
      log(`Could not notify clan owner ${clanOwner.nickname}: ${error}`);
    }

    // Уведомляем заместителя, если есть
    if (targetClan.deputyId) {
      const deputy = await storage.getBotUser(targetClan.deputyId);
      if (deputy) {
        try {
          await bot.sendMessage(parseInt(deputy.telegramId), requestText, { reply_markup: keyboard });
        } catch (error) {
          log(`Could not notify clan deputy ${deputy.nickname}: ${error}`);
        }
      }
    }

    // Уведомляем отправителя запроса
    await bot.sendMessage(chatId, 
      `Запрос отправлен!\n\n` +
      `Ваш запрос на вступление в клан "${targetClan.name}" отправлен администрации клана.\n\n` +
      `Ожидайте ответа.`
    );

    log(`Clan join request created: ${user.nickname} -> ${targetClan.name} (request ID: ${joinRequest.id})`);
  } catch (error) {
    log(`Error requesting clan join: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отправке запроса.');
  }
}

// Принять запрос на вступление в клан
async function acceptClanJoinRequest(chatId: number, admin: BotUser, requestId: string) {
  try {
    // Получаем все запросы и находим нужный
    const allClans = await storage.getAllClans();
    let request = null;

    for (const clan of allClans) {
      const clanRequests = await storage.getClanJoinRequests(clan.id);
      const foundRequest = clanRequests.find(r => r.id === requestId);
      if (foundRequest) {
        request = foundRequest;
        break;
      }
    }

    if (!request || request.status !== 'pending') {
      await bot.sendMessage(chatId, 'Запрос не найден или уже обработан.');
      return;
    }

    const clan = await storage.getClan(request.clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    // Проверяем права администратора
    const isAdmin = await storage.isUserClanAdmin(admin.id, request.clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const requestUser = await storage.getBotUser(request.userId);
    if (!requestUser) {
      await bot.sendMessage(chatId, 'Пользователь не найден.');
      return;
    }

    // Проверяем, что пользователь еще не в клане
    const userClan = await storage.getUserClan(request.userId);
    if (userClan) {
      await bot.sendMessage(chatId, 'Пользователь уже состоит в другом клане.');
      await storage.updateClanJoinRequest(requestId, { 
        status: 'rejected', 
        processedAt: new Date().toISOString(),
        processedBy: admin.id 
      });
      return;
    }

    // Проверяем количество участников
    const membersCount = await storage.getClanMembersCount(request.clanId);
    if (membersCount >= parseInt(clan.maxMembers)) {
      await bot.sendMessage(chatId, 'В клане нет свободных мест.');
      return;
    }

    // Добавляем пользователя в клан
    await storage.createClanMembership({
      clanId: request.clanId,
      userId: request.userId
    });

    // Обновляем статус запроса
    await storage.updateClanJoinRequest(requestId, { 
      status: 'accepted', 
      processedAt: new Date().toISOString(),
      processedBy: admin.id 
    });

    // Уведомляем администратора
    await bot.sendMessage(chatId, 
      `Пользователь ${requestUser.nickname} принят в клан "${clan.name}"!\n\n` +
      `Участников в клане: ${membersCount + 1}/${clan.maxMembers}`
    );

    // Уведомляем нового участника
    try {
      await bot.sendMessage(parseInt(requestUser.telegramId), 
        `Поздравляем!

Вы приняты в клан "${clan.name}"!
Принял: ${admin.nickname}

Добро пожаловать в команду!`
      );
    } catch (error) {
      log(`Could not notify accepted user ${requestUser.nickname}: ${error}`);
    }

    log(`User ${requestUser.nickname} accepted to clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error accepting clan join request: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при принятии запроса.');
  }
}

// Отклонить запрос на вступление в клан
async function rejectClanJoinRequest(chatId: number, admin: BotUser, requestId: string) {
  try {
    // Получаем все запросы и находим нужный
    const allClans = await storage.getAllClans();
    let request = null;

    for (const clan of allClans) {
      const clanRequests = await storage.getClanJoinRequests(clan.id);
      const foundRequest = clanRequests.find(r => r.id === requestId);
      if (foundRequest) {
        request = foundRequest;
        break;
      }
    }

    if (!request || request.status !== 'pending') {
      await bot.sendMessage(chatId, 'Запрос не найден или уже обработан.');
      return;
    }

    const clan = await storage.getClan(request.clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    // Проверяем права администратора
    const isAdmin = await storage.isUserClanAdmin(admin.id, request.clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const requestUser = await storage.getBotUser(request.userId);
    if (!requestUser) {
      await bot.sendMessage(chatId, 'Пользователь не найден.');
      return;
    }

    // Обновляем статус запроса
    await storage.updateClanJoinRequest(requestId, { 
      status: 'rejected', 
      processedAt: new Date().toISOString(),
      processedBy: admin.id 
    });

    // Уведомляем администратора
    await bot.sendMessage(chatId, 
      `Запрос от пользователя ${requestUser.nickname} отклонен.`
    );

    // Уведомляем пользователя
    try {
      await bot.sendMessage(parseInt(requestUser.telegramId), 
        `Ваш запрос на вступление в клан "${clan.name}" отклонен.

Попробуйте найти другой клан или создать свой!`
      );
    } catch (error) {
      log(`Could not notify rejected user ${requestUser.nickname}: ${error}`);
    }

    log(`User ${requestUser.nickname} rejected from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error rejecting clan join request: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при отклонении запроса.');
  }
}

// Показать запросы на вступление в клан
async function showClanRequests(chatId: number, admin: BotUser, clanId: string) {
  try {
    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для просмотра запросов этого клана.');
      return;
    }

    const clan = await storage.getClan(clanId);
    const requests = await storage.getClanJoinRequests(clanId);

    if (requests.length === 0) {
      await bot.sendMessage(chatId, 
        `Запросы в клан "${clan?.name}"\n\n` +
        `Нет активных запросов на вступление.`
      );
      return;
    }

    let requestText = `Запросы в клан "${clan?.name}"\n\n`;
    const buttons = [];

    for (const request of requests.slice(0, 10)) {
      const requestUser = await storage.getBotUser(request.userId);
      if (requestUser) {
        requestText += `${requestUser.nickname}\n`;
        requestText += `Баланс: ${requestUser.hamsters} хамяфков\n`;
        requestText += `${new Date(request.requestedAt).toLocaleDateString('ru-RU')}\n\n`;

        buttons.push([
          { text: `Принять ${requestUser.nickname}`, callback_data: `accept_join_req_${request.id}` },
          { text: `Отклонить ${requestUser.nickname}`, callback_data: `reject_join_req_${request.id}` }
        ]);
      }
    }

    buttons.push([{ text: 'Назад к клану', callback_data: 'my_clan' }]);

    const keyboard = { inline_keyboard: buttons };
    await bot.sendMessage(chatId, requestText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error showing clan requests: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке запросов.');
  }
}

// Начать назначение заместителя
async function startSetDeputy(chatId: number, owner: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const members = await storage.getClanMembers(clanId);
    if (members.length <= 1) {
      await bot.sendMessage(chatId, 'В клане нет других участников для назначения заместителем.');
      return;
    }

    // Показываем список участников и просим ввести никнейм
    let membersText = `Назначение заместителя\n\nУчастники клана:\n\n`;

    for (const member of members) {
      if (member.userId !== owner.id) { // Исключаем владельца
        const memberUser = await storage.getBotUser(member.userId);
        if (memberUser) {
          // Не показываем владельца клана, если админ - заместитель
          if (clan.ownerId === memberUser.id && owner.id !== clan.ownerId) {
            continue;
          }
          membersText += `${memberUser.nickname}\n`;
        }
      }
    }

    membersText += `\nНапишите никнейм пользователя, которого хотите назначить заместителем:`;

    // Устанавливаем состояние ожидания ввода никнейма заместителя
    await storage.updateBotUser(owner.id, {
      registrationStep: `setting_deputy_${clanId}`
    });

    await bot.sendMessage(chatId, membersText);
  } catch (error) {
    log(`Error starting set deputy: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Снять заместителя
async function removeClanDeputy(chatId: number, owner: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    if (!clan.deputyId) {
      await bot.sendMessage(chatId, 'В клане нет заместителя.');
      return;
    }

    const deputy = await storage.getBotUser(clan.deputyId);
    await storage.setClanDeputy(clanId, null);

    await bot.sendMessage(chatId, 
      `${deputy?.nickname || 'Заместитель'} снят с должности заместителя клана "${clan.name}".`
    );

    if (deputy) {
      try {
        await bot.sendMessage(parseInt(deputy.telegramId), 
          `Вы сняты с должности заместителя клана "${clan.name}".`
        );
      } catch (error) {
        log(`Could not notify removed deputy ${deputy.nickname}: ${error}`);
      }
    }

    // Обновляем информацию о клане
    setTimeout(() => showMyClan(chatId, owner), 1000);
  } catch (error) {
    log(`Error removing clan deputy: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при снятии заместителя.');
  }
}

// Обработать ввод никнейма для назначения заместителем
async function handleDeputyNicknameInput(chatId: number, owner: BotUser, nickname: string) {
  try {
    const registrationStep = owner.registrationStep;
    if (!registrationStep || !registrationStep.startsWith('setting_deputy_')) {
      return;
    }

    const clanId = registrationStep.replace('setting_deputy_', '');

    const clan = await storage.getClan(clanId);
    if (!clan || clan.ownerId !== owner.id) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      await storage.updateBotUser(owner.id, { registrationStep: 'none' });
      return;
    }

    // Найти пользователя по никнейму
    const deputyUser = await storage.getBotUserByNickname(nickname);
    if (!deputyUser) {
      await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что пользователь состоит в этом клане
    const userClan = await storage.getUserClan(deputyUser.id);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, `Пользователь "${nickname}" не состоит в этом клане. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что это не владелец клана
    if (deputyUser.id === owner.id) {
      await bot.sendMessage(chatId, 'Вы не можете назначить себя заместителем. Попробуйте еще раз:');
      return;
    }

    // Назначить заместителя
    await storage.setClanDeputy(clanId, deputyUser.id);

    // Сбросить состояние
    await storage.updateBotUser(owner.id, { registrationStep: 'none' });

    await bot.sendMessage(chatId, 
      `${deputyUser.nickname} назначен заместителем клана "${clan.name}"!\n\n` +
      `Заместитель получает все права администратора клана, кроме права удаления клана.`
    );

    // Уведомляем нового заместителя
    try {
      await bot.sendMessage(parseInt(deputyUser.telegramId), 
        `Поздравляем!

Вы назначены заместителем клана "${clan.name}"!\n` +
        `Теперь у вас есть права администратора клана.`
      );
    } catch (error) {
      log(`Could not notify new deputy ${deputyUser.nickname}: ${error}`);
    }

    // Показать обновленную информацию о клане
    setTimeout(() => showMyClan(chatId, owner), 1000);

    log(`${deputyUser.nickname} appointed as deputy of clan ${clan.name} by ${owner.nickname}`);
  } catch (error) {
    log(`Error handling deputy nickname input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при назначении заместителя.');
    await storage.updateBotUser(owner.id, { registrationStep: 'none' });
  }
}

// Начать удаление участника
async function startRemoveMember(chatId: number, admin: BotUser, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const members = await storage.getClanMembers(clanId);
    if (members.length <= 1) {
      await bot.sendMessage(chatId, 'В клане нет других участников для удаления.');
      return;
    }

    // Показываем список участников и просим ввести никнейм
    let membersText = `Удаление участника из клана\n\nУчастники клана:\n\n`;

    for (const member of members) {
      if (member.userId !== admin.id) { // Исключаем администратора
        const memberUser = await storage.getBotUser(member.userId);
        if (memberUser) {
          // Не показываем владельца клана, если админ - заместитель
          if (clan.ownerId === memberUser.id && admin.id !== clan.ownerId) {
            continue;
          }
          membersText += `${memberUser.nickname}\n`;
        }
      }
    }

    membersText += `\nНапишите никнейм участника, которого хотите удалить из клана:`;

    // Устанавливаем состояние ожидания ввода никнейма для удаления
    await storage.updateBotUser(admin.id, {
      registrationStep: `removing_member_${clanId}`
    });

    await bot.sendMessage(chatId, membersText);
  } catch (error) {
    log(`Error starting remove member: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Обработать ввод никнейма для удаления участника
async function handleRemoveMemberNicknameInput(chatId: number, admin: BotUser, nickname: string) {
  try {
    const registrationStep = admin.registrationStep;
    if (!registrationStep || !registrationStep.startsWith('removing_member_')) {
      return;
    }

    const clanId = registrationStep.replace('removing_member_', '');

    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      await storage.updateBotUser(admin.id, { registrationStep: 'none' });
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      await storage.updateBotUser(admin.id, { registrationStep: 'none' });
      return;
    }

    // Найти пользователя по никнейму
    const memberUser = await storage.getBotUserByNickname(nickname);
    if (!memberUser) {
      await bot.sendMessage(chatId, `Пользователь с никнеймом "${nickname}" не найден. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что пользователь состоит в этом клане
    const userClan = await storage.getUserClan(memberUser.id);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, `Пользователь "${nickname}" не состоит в этом клане. Попробуйте еще раз:`);
      return;
    }

    // Проверить, что это не сам администратор
    if (memberUser.id === admin.id) {
      await bot.sendMessage(chatId, 'Вы не можете удалить себя из клана. Попробуйте еще раз:');
      return;
    }

    // Заместитель не может удалить владельца
    if (clan.ownerId === memberUser.id && admin.id !== clan.ownerId) {
      await bot.sendMessage(chatId, 'Заместитель не может удалить владельца клана. Попробуйте еще раз:');
      return;
    }

    // Подтверждение удаления
    const confirmText = `Подтверждение удаления участника\n\n` +
      `Участник: ${memberUser.nickname}\n` +
      `Клан: ${clan.name}\n\n` +
      `Вы уверены, что хотите удалить этого участника из клана?`;

    // Используем более короткую callback_data чтобы избежать BUTTON_DATA_INVALID
    const shortCallbackData = `crm_${memberUser.id.slice(-8)}_${clanId.slice(-8)}`;
    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, удалить', callback_data: shortCallbackData },
          { text: 'Отменить', callback_data: 'my_clan' }
        ]
      ]
    };

    // Сбросить состояние
    await storage.updateBotUser(admin.id, { registrationStep: 'none' });

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });

    log(`Remove member confirmation requested: ${memberUser.nickname} from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error handling remove member nickname input: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении участника.');
    await storage.updateBotUser(admin.id, { registrationStep: 'none' });
  }
}

// Подтвердить удаление участника
async function confirmRemoveMember(chatId: number, admin: BotUser, memberId: string, clanId: string) {
  try {
    const clan = await storage.getClan(clanId);
    if (!clan) {
      await bot.sendMessage(chatId, 'Клан не найден.');
      return;
    }

    const isAdmin = await storage.isUserClanAdmin(admin.id, clanId);
    if (!isAdmin) {
      await bot.sendMessage(chatId, 'У вас нет прав для управления этим кланом.');
      return;
    }

    const memberUser = await storage.getBotUser(memberId);
    if (!memberUser) {
      await bot.sendMessage(chatId, 'Участник не найден.');
      return;
    }

    // Проверяем, что участник в клане
    const userClan = await storage.getUserClan(memberId);
    if (!userClan || userClan.id !== clanId) {
      await bot.sendMessage(chatId, 'Участник не состоит в этом клане.');
      return;
    }

    // Заместитель не может удалить владельца
    if (clan.ownerId === memberId && admin.id !== clan.ownerId) {
      await bot.sendMessage(chatId, 'Заместитель не может удалить владельца клана.');
      return;
    }

    // Если удаляем заместителя, сбрасываем его статус
    if (clan.deputyId === memberId) {
      await storage.setClanDeputy(clanId, null);
    }

    // Удаляем участника из клана
    await storage.removeClanMember(memberId);

    await bot.sendMessage(chatId, 
      `${memberUser.nickname} удален из клана "${clan.name}".\n\n` +
      `Удалил: ${admin.nickname}`
    );

    // Уведомляем удаленного участника
    try {
      await bot.sendMessage(parseInt(memberUser.telegramId), 
        `Вы исключены из клана "${clan.name}".\n\n` +
        `Исключил: ${admin.nickname}`
      );
    } catch (error) {
      log(`Could not notify removed member ${memberUser.nickname}: ${error}`);
    }

    // Обновляем информацию о клане
    setTimeout(() => showMyClan(chatId, admin), 1000);

    log(`${memberUser.nickname} removed from clan ${clan.name} by ${admin.nickname}`);
  } catch (error) {
    log(`Error confirming remove member: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при удалении участника.');
  }
}

// Подтвердить выход из клана
async function confirmLeaveClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      return;
    }

    // Владелец не может выйти из клана - только удалить его
    if (userClan.ownerId === user.id) {
      await bot.sendMessage(chatId, 'Владелец клана не может выйти из клана. Удалите клан или передайте права другому участнику.');
      return;
    }

    const confirmText = `Выход из клана\n\n` +
      `Вы уверены, что хотите покинуть клан "${userClan.name}"?\n\n` +
      `${userClan.deputyId === user.id ? 'Внимание: Вы потеряете права заместителя клана!' : ''}`;

    const keyboard = {
      inline_keyboard: [
        [
          { text: 'Да, выйти', callback_data: 'confirm_leave_clan' },
          { text: 'Отменить', callback_data: 'cancel_leave_clan' }
        ]
      ]
    };

    await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
  } catch (error) {
    log(`Error confirming leave clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка.');
  }
}

// Выйти из клана
async function leaveClan(chatId: number, user: BotUser) {
  try {
    const userClan = await storage.getUserClan(user.id);

    if (!userClan) {
      await bot.sendMessage(chatId, 'Вы не состоите в клане.');
      return;
    }

    // Владелец не может выйти из клана
    if (userClan.ownerId === user.id) {
      await bot.sendMessage(chatId, 'Владелец клана не может выйти из клана.');
      return;
    }

    const isDeputy = userClan.deputyId === user.id;

    // Если заместитель выходит, убираем его статус
    if (isDeputy) {
      await storage.setClanDeputy(userClan.id, null);
    }

    // Удаляем участника из клана
    await storage.removeClanMember(user.id);

    await bot.sendMessage(chatId, 
      `Вы покинули клан "${userClan.name}".\n\n` +
      `${isDeputy ? 'Ваши права заместителя сняты.' : ''}`
    );

    // Уведомляем владельца клана
    const owner = await storage.getBotUser(userClan.ownerId);
    if (owner) {
      await bot.sendMessage(owner.telegramId, 
        `${user.nickname} покинул клан "${userClan.name}".\n\n` +
        `${isDeputy ? `${user.nickname} больше не является заместителем.` : ''}`
      );
    }

    // Показываем меню кланов
    setTimeout(() => showClanMenu(chatId, user), 1000);

    log(`${user.nickname} left clan ${userClan.name}${isDeputy ? ' (was deputy)' : ''}`);
  } catch (error) {
    log(`Error leaving clan: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при выходе из клана.');
  }
}

// Stub functions for missing handlers
async function handleForwardedMessage(chatId: number, user: BotUser, msg: any) {
  if (user.registrationStep !== 'awaiting_post_message') {
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');

  if (adInfo.type !== 'post_view') {
    return;
  }

  // Save the forwarded message content
  const messageText = msg.text || msg.caption || '';
  const channelId = msg.forward_from_chat?.id;
  const messageId = msg.forward_from_message_id;

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      postMessage: messageText,
      channelId: channelId ? channelId.toString() : null,
      messageId: messageId ? messageId.toString() : null
    }),
    registrationStep: 'awaiting_post_price'
  });

  await bot.sendMessage(chatId, `Сообщение сохранено!

Теперь укажите цену за просмотр (от 100 до 500 хамяфков):`);
}

async function handleChannelAdInput(chatId: number, user: BotUser, text: string) {
  // Validate channel link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`);
    return;
  }

  // Check if bot has admin rights in the channel
  const adminCheck = await checkBotAdminRights(text);
  if (!adminCheck.isAdmin) {
    await bot.sendMessage(chatId, `❌ ${adminCheck.message}

Для создания рекламы канала:
1. Добавьте бота в ваш канал
2. Сделайте его администратором
3. Попробуйте снова`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'channel',
      link: text,
      title: title
    }),
    registrationStep: 'awaiting_ad_price'
  });

  await bot.sendMessage(chatId, `✅ Канал принят: ${title}

Бот является администратором и может отслеживать подписки.

Теперь укажите цену за подписчика (от 600 до 2000 хамяфков):`);
}

async function handleChatAdInput(chatId: number, user: BotUser, text: string) {
  // Validate chat link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш чат в формате:
• @chat_name
• https://t.me/chat_name

Пример: @my_chat`);
    return;
  }

  // Check if bot has admin rights in the chat
  const adminCheck = await checkBotAdminRights(text);
  if (!adminCheck.isAdmin) {
    await bot.sendMessage(chatId, `❌ ${adminCheck.message}

Для создания рекламы чата:
1. Добавьте бота в ваш чат
2. Сделайте его администратором
3. Попробуйте снова`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'chat',
      link: text,
      title: title
    }),
    registrationStep: 'awaiting_ad_price'
  });

  await bot.sendMessage(chatId, `✅ Чат принят: ${title}

Бот является администратором и может отслеживать подписки.

Теперь укажите цену за участника (от 600 до 2000 хамяфков):`);
}

async function handlePostViewInput(chatId: number, user: BotUser, text: string) {
  // Validate channel link format
  if (!isValidTelegramLink(text)) {
    await bot.sendMessage(chatId, `Неверный формат ссылки!

Отправьте ссылку на ваш канал в формате:
• @channel_name
• https://t.me/channel_name

Пример: @my_channel`);
    return;
  }

  const title = extractTitleFromLink(text);

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      type: 'post_view',
      channelLink: text,
      title: title
    }),
    registrationStep: 'awaiting_post_message'
  });

  await bot.sendMessage(chatId, `Канал принят: ${title}

Теперь перешлите сообщение из этого канала, которое должны просматривать пользователи.

Просто перешлите любое сообщение из канала сюда.`);
}

async function handlePostPriceInput(chatId: number, user: BotUser, text: string) {
  const price = parseInt(text);
  const adInfo = JSON.parse(user.password || '{}');

  // Different validation for different ad types
  if (adInfo.type === 'channel' || adInfo.type === 'chat') {
    // For channels and chats: 600-2000 hamsters per subscriber
    if (isNaN(price) || price < 600 || price > 2000) {
      const typeText = adInfo.type === 'channel' ? 'подписчика' : 'участника';
      await bot.sendMessage(chatId, `Неверная цена! Укажите цену от 600 до 2000 хамяфков за ${typeText}.`);
      return;
    }
  } else {
    // For post views: 100-500 hamsters per view
    if (isNaN(price) || price < 100 || price > 500) {
      await bot.sendMessage(chatId, 'Неверная цена! Укажите цену от 100 до 500 хамяфков за просмотр.');
      return;
    }
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      price: price
    }),
    registrationStep: adInfo.type === 'post_view' ? 'awaiting_post_views' : 'awaiting_ad_subscribers'
  });

  if (adInfo.type === 'post_view') {
    await bot.sendMessage(chatId, `Цена установлена: ${price} хамяфков за просмотр.

Сколько просмотров вам нужно? (минимум 1):`);
  } else {
    const typeText = adInfo.type === 'channel' ? 'подписчиков' : 'участников';
    await bot.sendMessage(chatId, `Цена установлена: ${price} хамяфков за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}.

Сколько ${typeText} вам нужно? (минимум 1):`);
  }
}

async function handleAdSubscribersInput(chatId: number, user: BotUser, text: string) {
  const subscribers = parseInt(text);

  if (isNaN(subscribers) || subscribers < 1) {
    await bot.sendMessage(chatId, 'Неверное количество подписчиков! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 600;
  const totalAmount = subscribers * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalAmount > userBalance) {
    await bot.sendMessage(chatId, 
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalAmount - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      subscribers: subscribers,
      totalAmount: totalAmount
    }),
    registrationStep: 'awaiting_ad_confirmation'
  });

  const typeText = adInfo.type === 'channel' ? 'канала' : 'чата';
  const subscriberText = adInfo.type === 'channel' ? 'подписчиков' : 'участников';

  const confirmText = `Подтверждение рекламы ${typeText}

${adInfo.type === 'channel' ? 'Канал' : 'Чат'}: ${adInfo.title}
Цена за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}: ${adInfo.price} хамяфков
Количество ${subscriberText}: ${subscribers}
Общая стоимость: ${totalAmount} хамяфков

Средства (${totalAmount} хамяфков) будут списаны с вашего баланса после подтверждения.`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать рекламу', callback_data: 'confirm_ad_creation' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function handlePostViewsInput(chatId: number, user: BotUser, text: string) {
  const views = parseInt(text);

  if (isNaN(views) || views < 1) {
    await bot.sendMessage(chatId, 'Неверное количество просмотров! Укажите число больше 0.');
    return;
  }

  const adInfo = JSON.parse(user.password || '{}');
  const price = adInfo.price || 100;
  const totalAmount = views * price;
  const userBalance = parseInt(user.hamsters || '0');

  if (totalAmount > userBalance) {
    await bot.sendMessage(chatId, 
      `Недостаточно средств!\n\n` +
      `Требуется: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${userBalance} хамяфков\n` +
      `Не хватает: ${totalAmount - userBalance} хамяфков`
    );
    return;
  }

  await storage.updateBotUser(user.id, {
    password: JSON.stringify({
      ...adInfo,
      views: views,
      totalAmount: totalAmount
    }),
    registrationStep: 'awaiting_post_view_confirmation'
  });

  const confirmText = `Подтверждение рекламы просмотра постов

Канал: ${adInfo.title}
Сообщение: [Сохранено]
Цена за просмотр: ${adInfo.price} хамяфков
Количество просмотров: ${adInfo.views}
Общая стоимость: ${adInfo.totalAmount} хамяфков

Средства (${adInfo.totalAmount} хамяфков) будут списаны с вашего баланса после подтверждения.`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Подтвердить и создать рекламу', callback_data: 'confirm_post_view_ad' }],
      [{ text: 'Отменить', callback_data: 'cancel_ad' }]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function confirmPassword(chatId: number, user: BotUser) {
  // Stub implementation
  log('confirmPassword called');
}

async function rejectPassword(chatId: number, user: BotUser) {
  // Stub implementation  
  log('rejectPassword called');
}

async function checkAdminRights(chatId: number, user: BotUser) {
  // Stub implementation
  log('checkAdminRights called');
}

async function confirmAdCreation(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.link || !adInfo.subscribers || !adInfo.totalAmount) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalAmount = parseInt(adInfo.totalAmount);

    if (totalAmount > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalAmount);

    // Create the ad task
    const newTask = await storage.createAdTask({
      creatorId: user.id,
      type: adInfo.type,
      title: adInfo.title || adInfo.link,
      link: adInfo.link,
      rewardPerSubscriber: adInfo.price.toString(),
      subscribersNeeded: adInfo.subscribers.toString(),
      subscribersGot: '0',
      totalAmount: adInfo.totalAmount.toString(),
      remainingAmount: adInfo.totalAmount.toString(),
      isActive: true,
      createdAt: new Date().toISOString()
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalAmount;
    const typeText = adInfo.type === 'channel' ? 'канал' : 'чат';

    await bot.sendMessage(chatId, 
      `✅ Реклама ${typeText}а создана!\n\n` +
      `${adInfo.type === 'channel' ? 'Канал' : 'Чат'}: ${adInfo.title}\n` +
      `Цена за ${adInfo.type === 'channel' ? 'подписчика' : 'участника'}: ${adInfo.price} хамяфков\n` +
      `Нужно ${adInfo.type === 'channel' ? 'подписчиков' : 'участников'}: ${adInfo.subscribers}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание активно и доступно другим пользователям!`
    );

    // Notify admin about new ad
    await notifyAdminAdCreated(user, adInfo, adInfo.title);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming ad creation: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании рекламы.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function confirmPostViewAd(chatId: number, user: BotUser) {
  try {
    const adInfo = JSON.parse(user.password || '{}');

    if (!adInfo.type || !adInfo.channelLink || !adInfo.views || !adInfo.totalAmount) {
      await bot.sendMessage(chatId, 'Ошибка данных рекламы. Попробуйте еще раз.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    const userBalance = parseInt(user.hamsters || '0');
    const totalAmount = parseInt(adInfo.totalAmount);

    if (totalAmount > userBalance) {
      await bot.sendMessage(chatId, 'Недостаточно средств для создания рекламы.');
      await showAdvertiseMenu(chatId, user);
      return;
    }

    // Deduct cost from user balance
    await storage.addHamsters(user.id, -totalAmount);

    // Create the post view ad task
    const newTask = await storage.createAdTask({
      creatorId: user.id,
      type: 'post_view',
      title: `Просмотр поста из ${adInfo.title}`,
      link: adInfo.channelLink,
      rewardPerSubscriber: adInfo.price.toString(),
      subscribersNeeded: adInfo.views.toString(),
      subscribersGot: '0',
      totalAmount: adInfo.totalAmount.toString(),
      remainingAmount: adInfo.totalAmount.toString(),
      isActive: true,
      createdAt: new Date().toISOString(),
      postMessage: adInfo.postMessage || null,
      channelId: adInfo.channelId || null,
      messageId: adInfo.messageId || null
    });

    // Reset user state
    await storage.updateBotUser(user.id, {
      password: '',
      registrationStep: 'none'
    });

    const newBalance = userBalance - totalAmount;

    await bot.sendMessage(chatId, 
      `✅ Реклама просмотра постов создана!\n\n` +
      `Канал: ${adInfo.title}\n` +
      `Цена за просмотр: ${adInfo.price} хамяфков\n` +
      `Нужно просмотров: ${adInfo.views}\n` +
      `Списано с баланса: ${totalAmount} хамяфков\n` +
      `Ваш баланс: ${newBalance} хамяфков\n\n` +
      `Задание активно и доступно другим пользователям!`
    );

    // Notify admin about new post view ad
    await notifyAdminPostViewAdCreated(user, adInfo);

    await showAdvertiseMenu(chatId, user);
  } catch (error: any) {
    log(`Error confirming post view ad: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при создании рекламы.');
    await showAdvertiseMenu(chatId, user);
  }
}

async function handleRoleConfiguration(chatId: number, userId: string, roleId: string) {
  try {
    // Get the role from storage
    const role = await storage.getCustomRole(roleId);
    if (!role) {
      await bot.sendMessage(chatId, 'Роль не найдена.');
      return;
    }

    // Check if the user is the owner of the chat where the role was created
    const isOwner = await checkChatOwner(role.chatId, userId);
    if (!isOwner) {
      await bot.sendMessage(chatId, 'Только владелец чата может настраивать роли.');
      return;
    }

    // Show role configuration menu with inline keyboard
    const permissions = JSON.parse(role.permissions || '[]');
    const keyboard = {
      inline_keyboard: [
        [
          {
            text: permissions.includes('mute') ? '✅ Мут' : '❌ Мут',
            callback_data: `toggle_perm_${roleId}_mute`
          }
        ],
        [
          {
            text: permissions.includes('ban') ? '✅ Бан' : '❌ Бан',
            callback_data: `toggle_perm_${roleId}_ban`
          }
        ],
        [
          {
            text: permissions.includes('manage_ads') ? '✅ Управление рекламой' : '❌ Управление рекламой',
            callback_data: `toggle_perm_${roleId}_manage_ads`
          }
        ],
        [
          {
            text: '✅ Сохранить настройки',
            callback_data: `save_role_${roleId}`
          }
        ]
      ]
    };

    await bot.sendMessage(chatId, 
      `🎯 Настройка роли "${role.displayName}"\n\n` +
      `Выберите разрешения для этой роли:\n\n` +
      `• Мут - команды "х мут" и "х размут"\n` +
      `• Бан - команды "х бан" и "х разбан"\n` +
      `• Управление рекламой - команды "х отключить рекламу" и "х включить рекламу"\n\n` +
      `Нажмите на кнопки для включения/отключения разрешений:`,
      {
        reply_markup: keyboard
      }
    );

    log(`Role configuration shown in chat for role ${roleId} to user ${userId}`);
  } catch (error: any) {
    log(`Error showing role configuration in chat: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при загрузке настроек роли.');
  }
}

async function showRoleConfigurationInChat(chatId: number, userId: string, roleId: string) {
  return await handleRoleConfiguration(chatId, userId, roleId);
}

export { bot };