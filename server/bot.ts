import TelegramBot from 'node-telegram-bot-api';
import { storage } from './storage';
import { log } from './vite';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '7835836644:AAGbTQg8B6tRyW4OHJSD04CRamiLz90XDKY';

if (!BOT_TOKEN) {
  throw new Error('TELEGRAM_BOT_TOKEN environment variable is required');
}

// Create bot instance
const bot = new TelegramBot(BOT_TOKEN, { polling: true });

// Bot message handlers
export function setupBot() {
  log('Setting up Telegram bot...');

  // Handle /start command
  bot.onText(/\/start/, async (msg) => {
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const firstName = msg.from?.first_name || '';
    const lastName = msg.from?.last_name || '';
    const username = msg.from?.username || '';

    try {
      // Check if user already exists
      let user = await storage.getBotUserByTelegramId(telegramId);
      
      if (!user) {
        // Create new user
        user = await storage.createBotUser({
          telegramId,
          nickname: '',
          firstName,
          lastName,
          username,
          isRegistered: false,
          registrationStep: 'none'
        });
      }

      if (user.isRegistered) {
        // Show main menu for registered users
        await showMainMenu(chatId, user.nickname);
      } else {
        // Start registration process
        await startRegistration(chatId, firstName);
        // Update user registration step
        await storage.updateBotUser(user.id, { registrationStep: 'awaiting_nickname' });
      }
    } catch (error) {
      log(`Error handling /start command: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  // Handle text messages (for nickname input)
  bot.on('message', async (msg) => {
    if (msg.text?.startsWith('/')) return; // Ignore commands
    
    const chatId = msg.chat.id;
    const telegramId = msg.from?.id.toString() || '';
    const text = msg.text || '';

    try {
      const user = await storage.getBotUserByTelegramId(telegramId);
      
      if (!user) return;

      if (user.registrationStep === 'awaiting_nickname') {
        await handleNicknameInput(chatId, user, text);
      }
    } catch (error) {
      log(`Error handling message: ${error}`);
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
        case 'profile':
          await showProfile(chatId, user);
          break;
        case 'back_to_menu':
          await showMainMenu(chatId, user.nickname);
          break;
        default:
          break;
      }
    } catch (error) {
      log(`Error handling callback query: ${error}`);
      await bot.sendMessage(chatId, 'Произошла ошибка. Попробуйте позже.');
    }
  });

  log('Telegram bot setup complete');
}

async function startRegistration(chatId: number, firstName: string) {
  const welcomeText = `Привет, ${firstName}! 👋

Добро пожаловать в наш бот! Для начала работы необходимо пройти регистрацию.

Пожалуйста, введите желаемый никнейм:`;

  await bot.sendMessage(chatId, welcomeText);
}

async function handleNicknameInput(chatId: number, user: any, nickname: string) {
  // Validate nickname
  if (nickname.length < 3) {
    await bot.sendMessage(chatId, 'Никнейм должен содержать минимум 3 символа. Попробуйте еще раз:');
    return;
  }

  if (nickname.length > 20) {
    await bot.sendMessage(chatId, 'Никнейм не должен превышать 20 символов. Попробуйте еще раз:');
    return;
  }

  if (!/^[a-zA-Z0-9_]+$/.test(nickname)) {
    await bot.sendMessage(chatId, 'Никнейм может содержать только латинские буквы, цифры и знак подчеркивания. Попробуйте еще раз:');
    return;
  }

  // Check if nickname is unique
  const existingUser = await storage.getBotUserByNickname(nickname);
  if (existingUser) {
    await bot.sendMessage(chatId, 'Этот никнейм уже занят. Выберите другой:');
    return;
  }

  // Update user with nickname and complete registration
  await storage.updateBotUser(user.id, {
    nickname,
    isRegistered: true,
    registrationStep: 'none'
  });

  await bot.sendMessage(chatId, `✅ Регистрация завершена успешно!

Ваш никнейм: ${nickname}`);

  // Show main menu
  setTimeout(() => showMainMenu(chatId, nickname), 1000);
}

async function showMainMenu(chatId: number, nickname: string) {
  const menuText = `Главное меню

Добро пожаловать, ${nickname}! 

Выберите действие:`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '👤 Профиль', callback_data: 'profile' }]
    ]
  };

  await bot.sendMessage(chatId, menuText, { reply_markup: keyboard });
}

async function showProfile(chatId: number, user: any) {
  const profileText = `👤 Ваш профиль

📱 Telegram ID: ${user.telegramId}
🎯 Никнейм: ${user.nickname}
👤 Имя: ${user.firstName || 'Не указано'}
📝 Username: ${user.username ? '@' + user.username : 'Не указан'}`;

  const keyboard = {
    inline_keyboard: [
      [{ text: '⬅️ Назад в меню', callback_data: 'back_to_menu' }]
    ]
  };

  await bot.sendMessage(chatId, profileText, { reply_markup: keyboard });
}

export { bot };
