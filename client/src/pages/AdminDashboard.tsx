import { useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { BotUsers } from "@/components/BotUsers";
import { ChatMonitor } from "@/components/ChatMonitor";
import { MessageCenter } from "@/components/MessageCenter";
import { UserDialog } from "@/components/UserDialog";
import { Bot, Users, MessageSquare, Activity, MessageCircle } from "lucide-react";

export function AdminDashboard() {
  const [activeTab, setActiveTab] = useState("users");

  return (
    <div className="min-h-screen bg-gray-50 dark:bg-gray-900 p-6">
      <div className="max-w-7xl mx-auto">
        <div className="mb-8">
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white mb-2">
            Панель управления ботом
          </h1>
          <p className="text-gray-600 dark:text-gray-400">
            Управляйте пользователями бота и мониторьте чаты в реальном времени
          </p>
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} className="space-y-6">
          <TabsList className="grid w-full grid-cols-5 lg:w-auto lg:grid-cols-5">
            <TabsTrigger value="users" className="flex items-center gap-2" data-testid="tab-users">
              <Users className="h-4 w-4" />
              Пользователи
            </TabsTrigger>
            <TabsTrigger value="dialogs" className="flex items-center gap-2" data-testid="tab-dialogs">
              <MessageCircle className="h-4 w-4" />
              Диалоги
            </TabsTrigger>
            <TabsTrigger value="chats" className="flex items-center gap-2" data-testid="tab-chats">
              <MessageSquare className="h-4 w-4" />
              Чаты
            </TabsTrigger>
            <TabsTrigger value="messages" className="flex items-center gap-2" data-testid="tab-messages">
              <Bot className="h-4 w-4" />
              Сообщения
            </TabsTrigger>
            <TabsTrigger value="stats" className="flex items-center gap-2" data-testid="tab-stats">
              <Activity className="h-4 w-4" />
              Статистика
            </TabsTrigger>
          </TabsList>

          <TabsContent value="users" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Пользователи бота</CardTitle>
                <CardDescription>
                  Управляйте пользователями и их настройками
                </CardDescription>
              </CardHeader>
              <CardContent>
                <BotUsers />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="dialogs" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Диалоги с пользователями</CardTitle>
                <CardDescription>
                  Просматривайте личные диалоги пользователей с ботом
                </CardDescription>
              </CardHeader>
              <CardContent>
                <UserDialog />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="chats" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Мониторинг чатов</CardTitle>
                <CardDescription>
                  Просматривайте активность в чатах, где присутствует бот
                </CardDescription>
              </CardHeader>
              <CardContent>
                <ChatMonitor />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="messages" className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Центр сообщений</CardTitle>
                <CardDescription>
                  Отправляйте сообщения пользователям бота через веб-интерфейс
                </CardDescription>
              </CardHeader>
              <CardContent>
                <MessageCenter />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="stats" className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Всего пользователей</CardTitle>
                  <Users className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold" data-testid="stat-total-users">-</div>
                  <p className="text-xs text-muted-foreground">
                    +0% с прошлого месяца
                  </p>
                </CardContent>
              </Card>
              
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Активных чатов</CardTitle>
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold" data-testid="stat-active-chats">-</div>
                  <p className="text-xs text-muted-foreground">
                    +0% с прошлого месяца
                  </p>
                </CardContent>
              </Card>
              
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Активность</CardTitle>
                  <Bot className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold text-green-600" data-testid="stat-messages-today">
                    Онлайн
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Бот работает нормально
                  </p>
                </CardContent>
              </Card>
              
              <Card>
                <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
                  <CardTitle className="text-sm font-medium">Активность</CardTitle>
                  <Activity className="h-4 w-4 text-muted-foreground" />
                </CardHeader>
                <CardContent>
                  <div className="text-2xl font-bold" data-testid="stat-activity">Онлайн</div>
                  <p className="text-xs text-muted-foreground">
                    Бот работает нормально
                  </p>
                </CardContent>
              </Card>
            </div>
          </TabsContent>
        </Tabs>
      </div>
    </div>
  );
}