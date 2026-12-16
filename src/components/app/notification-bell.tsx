import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Bell, CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { formatDateTime } from "@/lib/format";
import {
  listWorkspaceNotifications,
  markWorkspaceNotificationRead,
} from "@/server/modules/court-diary.functions";
import { markAllWorkspaceNotificationsRead } from "@/server/modules/reminders.functions";

function targetTabForNotification(notificationType: string) {
  if (notificationType.startsWith("court_reminder")) return "reminders" as const;
  if (notificationType.startsWith("court_")) return "diary" as const;
  if (notificationType.startsWith("correction_") || notificationType.startsWith("closure_")) {
    return "approvals" as const;
  }
  return "files" as const;
}

export function NotificationBell() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const notificationsQuery = useQuery({
    queryKey: ["workspace-notifications"],
    queryFn: () => listWorkspaceNotifications(),
    refetchInterval: 60_000,
  });

  const markReadMutation = useMutation({
    mutationFn: markWorkspaceNotificationRead,
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
    },
  });

  const markAllMutation = useMutation({
    mutationFn: () => markAllWorkspaceNotificationsRead(),
    onSuccess: async (count) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["workspace-notifications"] }),
        queryClient.invalidateQueries({ queryKey: ["workspace-dashboard"] }),
      ]);
      if (count > 0) toast.success(`Marked ${count} notifications as read.`);
    },
  });

  const items = notificationsQuery.data ?? [];
  const unreadCount = items.filter((item) => item.read_at === null).length;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="relative"
          aria-label={`Notifications (${unreadCount} unread)`}
        >
          <Bell className="h-4 w-4" />
          {unreadCount > 0 && (
            <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-primary-foreground">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 p-0 sm:w-96">
        <div className="flex items-center justify-between border-b px-3.5 py-2.5">
          <div>
            <p className="text-sm font-semibold">Notifications</p>
            <p className="text-[11px] text-muted-foreground">{unreadCount} unread</p>
          </div>
          {unreadCount > 0 && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              disabled={markAllMutation.isPending}
              onClick={() => markAllMutation.mutate()}
            >
              <CheckCheck className="h-3.5 w-3.5" /> Mark all read
            </Button>
          )}
        </div>
        <div className="max-h-80 divide-y overflow-y-auto">
          {items.slice(0, 15).map((item) => {
            const isUnread = item.read_at === null;
            return (
              <div
                key={item.id}
                className={`space-y-1 px-3.5 py-2.5 text-xs ${isUnread ? "bg-primary/5" : ""}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium">
                    {item.matter_number} — {item.matter_title}
                  </span>
                  {isUnread && (
                    <Badge variant="default" className="h-4 px-1.5 text-[9px]">
                      New
                    </Badge>
                  )}
                </div>
                <p className="text-muted-foreground">{item.message ?? item.note}</p>
                <div className="flex items-center justify-between pt-1">
                  <span className="text-[11px] text-muted-foreground">
                    {formatDateTime(item.created_at)}
                  </span>
                  <div className="flex gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-6 px-2 text-[11px]"
                      onClick={() => {
                        if (isUnread) {
                          markReadMutation.mutate({ data: { notificationId: item.id } });
                        }
                        void navigate({
                          to: "/workspace",
                          search: {
                            tab: targetTabForNotification(item.notification_type),
                            matterId: item.matter_id || undefined,
                          },
                        });
                      }}
                    >
                      Open
                    </Button>
                    {isUnread && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="h-6 px-2 text-[11px]"
                        disabled={markReadMutation.isPending}
                        onClick={() =>
                          markReadMutation.mutate({ data: { notificationId: item.id } })
                        }
                      >
                        Read
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {items.length === 0 && (
            <p className="p-6 text-center text-xs text-muted-foreground">
              No notifications yet.
            </p>
          )}
        </div>
        <div className="border-t p-2 text-center">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 w-full text-xs"
            onClick={() =>
              void navigate({ to: "/workspace", search: { tab: "reminders" } })
            }
          >
            View Reminders &amp; Delivery Status
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
