# Overview

This is a full-stack web application that combines a React frontend with an Express.js backend and integrates with a Telegram bot. The project uses modern TypeScript throughout and follows a monorepo structure with shared types and schemas. The application appears to be designed for user management through both web interface and Telegram bot interactions, with PostgreSQL as the database backend.

# User Preferences

Preferred communication style: Simple, everyday language.
Bot language preferences: Russian language interface with Russian and English nickname support.
Removed emojis/stickers from bot interface per user request.

# System Architecture

## Frontend Architecture
- **Framework**: React with TypeScript using Vite as the build tool
- **UI Library**: Comprehensive component system using shadcn/ui with Radix UI primitives
- **Styling**: Tailwind CSS with custom design tokens and CSS variables for theming
- **State Management**: TanStack Query for server state management
- **Routing**: wouter for client-side routing
- **Form Handling**: React Hook Form with Zod validation integration

## Backend Architecture
- **Framework**: Express.js with TypeScript running on Node.js
- **Database ORM**: Drizzle ORM with PostgreSQL dialect
- **Storage**: In-memory storage implementation with interface for future database integration
- **API Design**: RESTful endpoints with structured error handling and request logging
- **Session Management**: PostgreSQL session store using connect-pg-simple

## Database Design
- **Primary Database**: File-based JSON storage for persistent data
- **Schema Management**: Centralized schema definitions in `shared/schema.ts` with Zod validation
- **Storage System**: FileStorage class with automatic JSON file management in `data/` directory
- **Data Files**: 
  - `data/users.json` for web application users with authentication
  - `data/bot_users.json` for Telegram bot user management with extended registration workflow including password creation and confirmation
- **Data Persistence**: All user accounts saved to local files, preserved across server restarts

## Bot Integration
- **Platform**: Telegram Bot API using node-telegram-bot-api
- **User Management**: Separate user system for bot users with multi-step registration flow
- **Registration Process**: 
  - Choice between creating new account or logging into existing account
  - Nickname validation with Russian/English character support  
  - Password creation with confirmation via inline keyboard buttons
  - Multi-step state management (awaiting_nickname, awaiting_password, awaiting_password_confirm, login_nickname, login_password, changing_nickname, changing_password, creating_ad_channel, creating_ad_chat, awaiting_ad_price, awaiting_ad_subscribers)
  - Account deletion with confirmation
  - Login system with nickname and password verification
- **Advertising System**: 
  - Two-part system: "Earn" and "Advertise" options
  - Advertising flow: channel/chat selection, admin permission requirements, custom price-per-subscriber input (600-2000 hamyafki range), subscriber count input, total cost calculation and confirmation
  - Earning system: task list display (filtered to exclude own tasks), subscription verification, hamyafki rewards based on advertiser's set price
  - Restriction: Task creators cannot complete their own advertising tasks
  - Admin permission requirement for subscription verification in channels/chats
  - **Penalty System with Second Chance**: Enhanced anti-unsubscribe system with improved user experience
    - 1-minute subscription monitoring after reward claim (configured for testing - easily changeable to 7 days)
    - Prevention of duplicate penalty checks for same user/task
    - Second chance mechanism: users who unsubscribe get a warning message and opportunity to resubscribe
    - Only applies final penalty if user doesn't resubscribe within the monitoring period
    - User notifications for penalty threats, cancellations, and successful completions
    - Admin notifications for all penalty applications
    - Real-time penalty checking every 3 seconds
- **Command Handling**: Structured bot command system with callback query support
- **Data Synchronization**: Shared schema types between web app and bot users

## Development Workflow
- **Build System**: Vite for frontend bundling with esbuild for backend compilation
- **Development Server**: Hot reload for both frontend and backend with error overlay
- **Type Safety**: Strict TypeScript configuration with path mapping for clean imports
- **Environment Management**: Environment variable validation with required database credentials

## External Dependencies

- **Database**: PostgreSQL database (configured via DATABASE_URL environment variable)
- **Telegram Bot API**: Integration requires TELEGRAM_BOT_TOKEN environment variable
- **Neon Database**: Uses @neondatabase/serverless for PostgreSQL connectivity
- **UI Components**: Extensive use of Radix UI primitives for accessible component foundation
- **Fonts**: Google Fonts integration (Architects Daughter, DM Sans, Fira Code, Geist Mono)
- **Development Tools**: Replit-specific plugins for development environment integration