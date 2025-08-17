# Overview

This is a full-stack web application that combines a React frontend with an Express.js backend and integrates with a Telegram bot. The project uses modern TypeScript throughout and follows a monorepo structure with shared types and schemas. The application appears to be designed for user management through both web interface and Telegram bot interactions, with PostgreSQL as the database backend.

# User Preferences

Preferred communication style: Simple, everyday language.
Bot language preferences: Russian language interface with Russian and English nickname support.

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
- **Primary Database**: PostgreSQL with Drizzle ORM for type-safe database operations
- **Schema Management**: Centralized schema definitions in `shared/schema.ts` with Zod validation
- **Migration System**: Drizzle Kit for database migrations and schema synchronization
- **Tables**: 
  - `users` table for web application users with authentication
  - `bot_users` table for Telegram bot user management with extended registration workflow including password creation and confirmation

## Bot Integration
- **Platform**: Telegram Bot API using node-telegram-bot-api
- **User Management**: Separate user system for bot users with multi-step registration flow
- **Registration Process**: 
  - Nickname validation with Russian/English character support
  - Password creation with confirmation via inline keyboard buttons
  - Multi-step state management (awaiting_nickname, awaiting_password, awaiting_password_confirm)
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