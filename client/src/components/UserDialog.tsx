
import { useState, useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Search, MessageSquare, User, Bot, ArrowLeft, RefreshCw } from "lucide-react";
import type { BotUser, Message } from "@shared/schema";

export function UserDialog() {
  const [selectedUser, setSelectedUser] = useState<BotUser | null>(null);
  const [searchQuery, setSearchQuery] = useState("");

  const { data: users = [], isLoading: isLoadingUsers } = useQuery<BotUser[]>({
    queryKey: ['/api/bot-users'],
  });

  const { data: messages = [], isLoading: isLoadingMessages, refetch } = useQuery<Message[]>({
    queryKey: ['/api/messages', selectedUser?.telegramId],
    enabled: !!selectedUser,
    refetchInterval: 3000, // Обновлять каждые 3 секунды
  });

  const filteredUsers = users.filter(user => 
    user.nickname?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.telegramId.includes(searchQuery) ||
    user.firstName?.toLowerCase().includes(searchQuery.toLowerCase()) ||
    user.lastName?.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const formatDate = (dateString: string) => {
    const date = new Date(dateString);
    const now = new Date();
    const diffInMinutes = Math.floor((now.getTime() - date.getTime()) / (1000 * 60));
    
    if (diffInMinutes < 1) {
      return "Только что";
    } else if (diffInMinutes < 60) {
      return `${diffInMinutes} мин назад`;
    } else if (diffInMinutes < 1440) {
      const hours = Math.floor(diffInMinutes / 60);
      return `${hours} час${hours === 1 ? '' : hours < 5 ? 'а' : 'ов'} назад`;
    } else {
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
    }
  };

  const getUserDisplayName = (user: BotUser) => {
    return user.nickname || user.firstName || `@${user.username}` || user.telegramId;
  };

  const getInitials = (user: BotUser) => {
    const name = getUserDisplayName(user);
    return name.slice(0, 2).toUpperCase();
  };

  if (selectedUser) {
    return (
      <div className="space-y-6">
        <div className="flex items-center space-x-4">
          <Button 
            variant="outline" 
            size="sm"
            onClick={() => setSelectedUser(null)}
            data-testid="button-back-to-users"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Назад к списку
          </Button>
          
          <div className="flex items-center space-x-3">
            <Avatar className="h-10 w-10">
              <AvatarFallback className="bg-blue-100 text-blue-600">
                {getInitials(selectedUser)}
              </AvatarFallback>
            </Avatar>
            <div>
              <h3 className="font-semibold">{getUserDisplayName(selectedUser)}</h3>
              <p className="text-sm text-gray-500">ID: {selectedUser.telegramId}</p>
            </div>
          </div>

          <Button
            variant="outline"
            size="sm"
            onClick={() => refetch()}
            disabled={isLoadingMessages}
            data-testid="button-refresh-messages"
          >
            <RefreshCw className={`h-4 w-4 mr-2 ${isLoadingMessages ? 'animate-spin' : ''}`} />
            Обновить
          </Button>
        </div>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center space-x-2">
              <MessageSquare className="h-5 w-5" />
              <span>Диалог с {getUserDisplayName(selectedUser)}</span>
            </CardTitle>
            <CardDescription>
              Переписка пользователя с ботом в реальном времени
            </CardDescription>
          </CardHeader>
          <CardContent>
            {isLoadingMessages ? (
              <div className="flex justify-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
              </div>
            ) : (
              <ScrollArea className="h-[600px] w-full rounded-md border p-4">
                {messages.length > 0 ? (
                  <div className="space-y-4">
                    {messages
                      .filter(msg => msg.telegramChatId === selectedUser.telegramId)
                      .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
                      .map((message) => (
                      <div 
                        key={message.id} 
                        className={`flex ${message.isFromBot ? 'justify-start' : 'justify-end'}`}
                        data-testid={`message-${message.id}`}
                      >
                        <div 
                          className={`max-w-[70%] rounded-lg p-3 ${
                            message.isFromBot 
                              ? 'bg-gray-100 dark:bg-gray-800' 
                              : 'bg-blue-500 text-white'
                          }`}
                        >
                          <div className="flex items-center space-x-2 mb-1">
                            {message.isFromBot ? (
                              <Bot className="h-4 w-4 text-gray-600 dark:text-gray-400" />
                            ) : (
                              <User className="h-4 w-4" />
                            )}
                            <span className="text-xs font-medium">
                              {message.isFromBot ? 'Бот' : message.userName}
                            </span>
                            <Badge variant="outline" className="text-xs">
                              {message.messageType}
                            </Badge>
                          </div>
                          
                          <p className="text-sm break-words" data-testid={`message-text-${message.id}`}>
                            {message.messageText || '(Медиа сообщение)'}
                          </p>
                          
                          <div className={`text-xs mt-2 ${
                            message.isFromBot 
                              ? 'text-gray-500 dark:text-gray-400' 
                              : 'text-blue-100'
                          }`}>
                            {formatDate(message.createdAt)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                    <MessageSquare className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p>Нет сообщений с этим пользователем</p>
                  </div>
                )}
              </ScrollArea>
            )}
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>Диалоги с пользователями</CardTitle>
          <CardDescription>
            Выберите пользователя для просмотра истории сообщений с ботом
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="relative">
              <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Поиск пользователя..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-8"
                data-testid="input-search-users"
              />
            </div>

            {isLoadingUsers ? (
              <div className="text-center py-8">
                <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600 mx-auto mb-4"></div>
                <p className="text-gray-600 dark:text-gray-400">Загрузка пользователей...</p>
              </div>
            ) : (
              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {filteredUsers.length > 0 ? (
                  filteredUsers.map((user) => (
                    <div
                      key={user.id}
                      className="flex items-center justify-between p-3 border rounded-lg hover:bg-gray-50 dark:hover:bg-gray-800 cursor-pointer transition-colors"
                      onClick={() => setSelectedUser(user)}
                      data-testid={`user-card-${user.id}`}
                    >
                      <div className="flex items-center space-x-3">
                        <Avatar className="h-10 w-10">
                          <AvatarFallback className="bg-blue-100 text-blue-600">
                            {getInitials(user)}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <p className="font-medium">{getUserDisplayName(user)}</p>
                          <div className="flex items-center space-x-2">
                            <p className="text-sm text-gray-500">ID: {user.telegramId}</p>
                            {user.isRegistered && (
                              <Badge variant="outline" className="text-xs">
                                Зарегистрирован
                              </Badge>
                            )}
                          </div>
                          {user.hamsters && (
                            <p className="text-xs text-gray-500">
                              Хамяфки: {user.hamsters}
                            </p>
                          )}
                        </div>
                      </div>
                      
                      <Button variant="ghost" size="sm">
                        <MessageSquare className="h-4 w-4" />
                      </Button>
                    </div>
                  ))
                ) : (
                  <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                    <User className="h-12 w-12 mx-auto mb-4 opacity-50" />
                    <p>
                      {searchQuery ? 'Пользователи не найдены' : 'Нет зарегистрированных пользователей'}
                    </p>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
