import TelegramBot from 'node-telegram-bot-api';
import { storage } from './storage';
import { log } from './vite';
import type { BotUser } from '@shared/schema';
import { promises as fs } from 'fs';
import { join } from 'path';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '7835836644:AAGbTQg8B6tRyW4OHJSD04CRamiLz90XDKY';
const ADMIN_ID = '5286005736'; // Admin Telegram ID

if (!BOT_TOKEN) {
  throw new Error('TELEGRAM_BOT_TOKEN environment variable is required');
}

// Create bot instance
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Bot message handlers
export function setupBot() {
  log('Setting up Telegram bot...');

  // Handle /start command
  bot.onText(/\/start(.*)/, async (msg, match) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const firstName = msg.from?.first_name || '';
    const lastName = msg.from?.last_name || '';
    const username = msg.from?.username || '';
    const referralCode = match?.[1]?.trim();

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
          await bot.sendMessage(chatId, '🎉 Добро пожаловать! Вы были приглашены другом. После регистрации вы и ваш друг получите бонусы! 🐹');
        }
      }

      if (user.isRegistered) {
        // Show main menu for registered users
        await showMainMenu(chatId, user.nickname);
      } else {
        // Show registration choice
        await showRegistrationChoice(chatId);
      }
    } catch (error) {
      log(`Error handling /start command: ${error}`);
      await notifyAdminError('Ошибка в команде /start', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle text messages (for nickname input and menu buttons)
  bot.on('message', async (msg) => {
    if (msg.text?.startsWith('/')) return; // Ignore commands
    
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const text = msg.text || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);
      
      if (!user) return;

      // Handle menu button clicks
      if (text === 'Профиль' && user.isRegistered) {
        await showProfile(chatId, user);
        return;
      }

      // Handle registration/editing states
      if (user.registrationStep === 'awaiting_nickname') {
        await handleNicknameInput(chatId, user, text);
      } else if (user.registrationStep === 'awaiting_password') {
        await handlePasswordInput(chatId, user, text);
      } else if (user.registrationStep === 'awaiting_password_confirm') {
        await handlePasswordConfirmation(chatId, user, text);
      } else if (user.registrationStep === 'changing_nickname') {
        await handleNicknameChange(chatId, user, text);
      } else if (user.registrationStep === 'changing_password') {
        await handlePasswordChange(chatId, user, text);
      } else if (user.registrationStep === 'login_nickname') {
        await handleLoginNickname(chatId, user, text);
      } else if (user.registrationStep === 'login_password') {
        await handleLoginPassword(chatId, user, text);
      } else if (user.registrationStep === 'awaiting_contact') {
        await bot.sendMessage(chatId, 'Пожалуйста, используйте кнопку "Поделиться контактом" для завершения регистрации.');
      }
    } catch (error) {
      log(`Error handling message: ${error}`);
      await notifyAdminError('Ошибка при обработке сообщения', error.toString(), telegramId);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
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
          await confirmPassword(chatId, user);
          break;
        case 'reject_password':
          await rejectPassword(chatId, user);
          break;
        case 'additional_menu':
          await showAdditionalMenu(chatId);
          break;
        case 'change_nickname':
          await startNicknameChange(chatId, user);
          break;
        case 'change_password':
          await startPasswordChange(chatId, user);
          break;
        case 'share_contact':
          await requestContact(chatId);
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
          
          // Update current user to awaiting nickname state
          await storage.updateBotUser(user.id, {
            registrationStep: 'awaiting_nickname'
          });
          
          await startNewRegistration(chatId, user.firstName || 'Пользователь');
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
          await startNewRegistration(chatId, user.firstName || 'Пользователь');
          await storage.updateBotUser(user.id, { registrationStep: 'awaiting_nickname' });
          break;
        case 'switch_accounts':
          await showAccountSwitcher(chatId, telegramId);
          break;
        default:
          // Handle account switching
          if (data.startsWith('switch_to_')) {
            const accountId = data.replace('switch_to_', '');
            await switchToAccount(chatId, telegramId, accountId);
          }
          break;
      }
    } catch (error) {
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

async function startNewRegistration(chatId: number, firstName: string) {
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

  // Store temporary password and ask for confirmation
  await storage.updateBotUser(user.id, {
    password: password, // Store temporarily
    registrationStep: 'awaiting_password_confirm'
  });

  const confirmText = `Вы выбрали пароль: "${password}"

Подтвердите, что это именно тот пароль, который вы хотите использовать:`;

  const keyboard = {
    inline_keyboard: [
      [
        { text: 'Да, подтверждаю', callback_data: 'confirm_password' },
        { text: 'Нет, изменить', callback_data: 'reject_password' }
      ]
    ]
  };

  await bot.sendMessage(chatId, confirmText, { reply_markup: keyboard });
}

async function handlePasswordConfirmation(chatId: number, user: BotUser, text: string) {
  // If user sends text while in confirmation state, ignore it
  await bot.sendMessage(chatId, 'Пожалуйста, используйте кнопки выше для подтверждения пароля.');
}

async function confirmPassword(chatId: number, user: BotUser) {
  // Move to contact sharing step
  await storage.updateBotUser(user.id, {
    registrationStep: 'awaiting_contact'
  });

  const contactText = `⚠️ ОБЯЗАТЕЛЬНЫЙ ШАГ ⚠️

Для завершения регистрации НЕОБХОДИМО поделиться контактом для безопасности.

Без предоставления контакта регистрация не будет завершена!

Нажмите кнопку ниже чтобы отправить ваш номер телефона:`;

  const keyboard = {
    keyboard: [
      [{ text: 'Поделиться контактом', request_contact: true }]
    ],
    one_time_keyboard: true,
    resize_keyboard: true
  };

  await bot.sendMessage(chatId, contactText, { reply_markup: keyboard });
}

async function rejectPassword(chatId: number, user: BotUser) {
  // Go back to password input
  await storage.updateBotUser(user.id, {
    password: null,
    registrationStep: 'awaiting_password'
  });

  await bot.sendMessage(chatId, `Хорошо, создайте новый пароль.
Пароль должен содержать минимум 6 символов:`);
}

async function showMainMenu(chatId: number, nickname: string) {
  const menuText = `Добро пожаловать, ${nickname}!`;

  const keyboard = {
    keyboard: [
      [{ text: 'Профиль' }]
    ],
    resize_keyboard: true,
    one_time_keyboard: false
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function showProfile(chatId: number, user: BotUser) {
  const hamsters = user.hamsters || '0';
  
  const profileText = `Профиль 🐹

ID: ${user.telegramId}
Текущий никнейм: ${user.nickname}
Хамяфки: ${hamsters} 🐹`;

  const keyboard = {
    inline_keyboard: [
      [{ text: 'Дополнительно', callback_data: 'additional_menu' }]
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
    [{ text: 'Поделиться контактом', callback_data: 'share_contact' }],
    [{ text: 'Реф ссылка 🔗', callback_data: 'referral_link' }]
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

// Handle contact sharing
bot.on('contact', async (msg) => {
  const chatId = msg.chat.id;
  const telegramId = msg.from?.id.toString() || '';
  const contact = msg.contact;

  if (!contact) return;

  try {
    const user = await storage.getBotUserByTelegramId(telegramId);
    if (!user) return;

    // Save phone number to user profile
    await storage.updateBotUser(user.id, {
      phoneNumber: contact.phone_number
    });

    // Check if this is during registration
    if (user.registrationStep === 'awaiting_contact') {
      // Complete registration
      await storage.updateBotUser(user.id, {
        isRegistered: true,
        registrationStep: 'none'
      });

      // Handle referral bonus
      if (user.referredBy) {
        // Give bonus to referrer
        await storage.addHamsters(user.referredBy, 5000);
        
        // Get referrer info for notification
        const referrer = await storage.getBotUser(user.referredBy);
        if (referrer) {
          await bot.sendMessage(referrer.telegramId, `🎉 Ваш друг ${user.nickname} зарегистрировался! Вы получили 5000 хамяфков! 🐹`);
          
          // Notify admin about referral bonus
          await notifyAdminReferralBonus(referrer, user);
        }
      }

      // Save contact to separate file for admin
      await saveContactToFile(user, contact);

      // Send notification to admin
      await notifyAdmin(user, contact);

      let registrationText = `Регистрация завершена успешно!

Никнейм: ${user.nickname}
Пароль: создан
Контакт: ${contact.phone_number}
Хамяфки: 0 🐹

Добро пожаловать в систему!`;

      if (user.referredBy) {
        registrationText += `\n\n🎉 Спасибо за использование реферальной ссылки!`;
      }

      await bot.sendMessage(chatId, registrationText, {
        reply_markup: { remove_keyboard: true }
      });

      // Show main menu after registration
      setTimeout(() => showMainMenu(chatId, user.nickname), 1500);
    } else {
      // Regular contact sharing (not during registration)
      // Notify admin about contact change
      await notifyAdminContactChange(user, contact);
      
      await bot.sendMessage(chatId, `Спасибо за предоставление контакта!

Номер: ${contact.phone_number}
Имя: ${contact.first_name} ${contact.last_name || ''}

Информация сохранена в профиле.`, {
        reply_markup: { remove_keyboard: true }
      });

      // Show profile after contact sharing
      setTimeout(() => showProfile(chatId, user), 1000);
    }
  } catch (error) {
    log(`Error handling contact: ${error}`);
    await bot.sendMessage(chatId, 'Произошла ошибка при сохранении контакта.');
  }
});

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
  } catch (error) {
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
    
    const referralText = `🔗 Ваша реферальная ссылка

Приглашайте друзей и получайте 5000 хамяфков за каждого зарегистрированного пользователя! 🐹

Ваша ссылка:
${referralLink}

Поделитесь этой ссылкой с друзьями!`;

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
    const adminMessage = `🆕 Новая регистрация в боте!

👤 Никнейм: ${user.nickname}
📱 Telegram ID: ${user.telegramId}
📞 Номер телефона: ${contact.phone_number}
👤 Имя: ${contact.first_name} ${contact.last_name || ''}
📝 Username: ${user.username ? '@' + user.username : 'Не указан'}
🕐 Дата: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin notification sent for new user: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin notification: ${error}`);
  }
}

async function notifyAdminAccountDeletion(user: BotUser) {
  try {
    const adminMessage = `🗑️ Удаление аккаунта!

👤 Никнейм: ${user.nickname}
📱 Telegram ID: ${user.telegramId}
📞 Номер телефона: ${user.phoneNumber || 'Не указан'}
👤 Имя: ${user.firstName} ${user.lastName || ''}
📝 Username: ${user.username ? '@' + user.username : 'Не указан'}
🕐 Дата удаления: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin notification sent for account deletion: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin account deletion notification: ${error}`);
  }
}

async function notifyAdminNicknameChange(user: BotUser, newNickname: string) {
  try {
    const adminMessage = `✏️ Изменение никнейма!

📱 Telegram ID: ${user.telegramId}
👤 Старый никнейм: ${user.nickname}
👤 Новый никнейм: ${newNickname}
👤 Имя: ${user.firstName} ${user.lastName || ''}
📝 Username: ${user.username ? '@' + user.username : 'Не указан'}
🕐 Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin notification sent for nickname change: ${user.nickname} -> ${newNickname}`);
  } catch (error) {
    log(`Error sending admin nickname change notification: ${error}`);
  }
}

async function notifyAdminContactChange(user: BotUser, contact: any) {
  try {
    const adminMessage = `📞 Изменение контакта!

👤 Никнейм: ${user.nickname}
📱 Telegram ID: ${user.telegramId}
📞 Старый номер: ${user.phoneNumber || 'Не указан'}
📞 Новый номер: ${contact.phone_number}
👤 Имя в контакте: ${contact.first_name} ${contact.last_name || ''}
📝 Username: ${user.username ? '@' + user.username : 'Не указан'}
🕐 Дата изменения: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin notification sent for contact change: ${user.nickname}`);
  } catch (error) {
    log(`Error sending admin contact change notification: ${error}`);
  }
}

async function notifyAdminError(operation: string, errorMessage: string, telegramId: string = 'Неизвестен') {
  try {
    const adminMessage = `⚠️ Ошибка в боте!

🔧 Операция: ${operation}
📱 Telegram ID: ${telegramId}
❌ Ошибка: ${errorMessage}
🕐 Дата: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin error notification sent: ${operation}`);
  } catch (error) {
    log(`Error sending admin error notification: ${error}`);
  }
}

async function notifyAdminReferralBonus(referrer: BotUser, newUser: BotUser) {
  try {
    const adminMessage = `🎁 Реферальный бонус выдан!

👤 Пригласивший: ${referrer.nickname} (${referrer.telegramId})
👤 Новый пользователь: ${newUser.nickname} (${newUser.telegramId})
💰 Бонус: 5000 хамяфков
🕐 Дата: ${new Date().toLocaleString('ru-RU')}`;

    await bot.sendMessage(ADMIN_ID, adminMessage);
    log(`Admin referral bonus notification sent: ${referrer.nickname} -> ${newUser.nickname}`);
  } catch (error) {
    log(`Error sending admin referral bonus notification: ${error}`);
  }
}

export { bot };