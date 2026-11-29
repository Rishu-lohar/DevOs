"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell, Menu, Moon, Search, Sun } from "lucide-react";
import { useTheme } from "@/components/providers/theme-provider";
import type { AuthenticatedProfile } from "@/lib/auth";
import { Avatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { apiRequest } from "@/lib/client-api";

type AppNotification = {
  id: string;
  title: string;
  message: string;
  readAt: string | null;
  createdAt: string;
};

export function Navbar({
  onMenuClick,
  profile,
}: {
  onMenuClick: () => void;
  profile: AuthenticatedProfile;
}) {
  const router = useRouter();
  const { theme, toggle } = useTheme();
  const [notifications, setNotifications] = React.useState<AppNotification[]>([]);
  const [unread, setUnread] = React.useState(0);
  const [logoutPending, setLogoutPending] = React.useState(false);
  const [logoutError, setLogoutError] = React.useState<string | null>(null);

  const refreshNotifications = React.useCallback(async () => {
    try {
      const data = await apiRequest<{ notifications: AppNotification[]; unreadCount: number }>("/api/notifications", {
        cache: "no-store",
      });
      setNotifications(data.notifications);
      setUnread(data.unreadCount);
    } catch (error) {
      console.error("Unable to load notifications", error);
    }
  }, []);

  React.useEffect(() => {
    let active = true;
    const refresh = () => {
      if (active) void refreshNotifications();
    };
    refresh();
    const interval = window.setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refresh);
    };
  }, [refreshNotifications]);

  const markRead = async (id: string) => {
    try {
      await apiRequest("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      setNotifications((current) =>
        current.map((notification) =>
          notification.id === id
            ? { ...notification, readAt: new Date().toISOString() }
            : notification,
        ),
      );
      setUnread((count) => Math.max(0, count - 1));
    } catch (error) {
      console.error("Unable to mark notification as read", error);
    }
  };

  const markAllRead = async () => {
    try {
      await apiRequest("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ markAll: true }),
      });
      setNotifications((current) =>
        current.map((notification) => ({
          ...notification,
          readAt: notification.readAt ?? new Date().toISOString(),
        })),
      );
      setUnread(0);
    } catch (error) {
      console.error("Unable to mark notifications as read", error);
    }
  };

  const logout = async () => {
    setLogoutPending(true);
    setLogoutError(null);
    try {
      const { error } = await createClient().auth.signOut();
      if (error) {
        setLogoutError("Unable to log out. Please try again.");
        return;
      }

      router.replace("/login");
      router.refresh();
    } catch {
      setLogoutError("Unable to log out. Please try again.");
    } finally {
      setLogoutPending(false);
    }
  };

  return (
    <header
      data-testid="app-navbar"
      className="sticky top-0 z-30 flex h-[var(--navbar-height)] shrink-0 items-center gap-2 border-b border-border bg-background px-3 sm:px-4"
    >
      <button
        onClick={onMenuClick}
        aria-label="Open navigation"
        data-testid="navbar-menu-button"
        className="rounded-md p-1.5 text-text-muted transition-colors duration-[140ms] hover:bg-surface-hover hover:text-text-primary lg:hidden"
      >
        <Menu className="h-4 w-4" />
      </button>

      <div className="relative hidden max-w-sm flex-1 sm:block">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-text-muted" />
        <input
          data-testid="navbar-search"
          placeholder="Search projects, tasks, repositories…"
          className="h-7 w-full rounded-md border border-border bg-surface pl-8 pr-12 text-[12px] text-text-primary outline-none transition-colors duration-[140ms] placeholder:text-text-muted hover:border-border-strong focus:border-accent"
        />
        <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border bg-surface-hover px-1 font-mono text-[10px] text-text-muted">
          ⌘K
        </kbd>
      </div>

      <div className="flex flex-1 items-center justify-end gap-1">
        <span className="mr-1 hidden items-center gap-1.5 rounded-md border border-border bg-surface px-2 py-1 text-[11px] text-text-secondary xl:inline-flex">
          <span className="h-1.5 w-1.5 rounded-full bg-success" />
          All systems operational
        </span>

        <Button
          variant="ghost"
          size="icon"
          onClick={toggle}
          aria-label="Toggle theme"
          data-testid="theme-toggle"
        >
          {theme === "dark" ? (
            <Moon className="h-3.5 w-3.5" />
          ) : (
            <Sun className="h-3.5 w-3.5" />
          )}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Notifications"
              data-testid="notifications-trigger"
              className="relative"
            >
              <Bell className="h-3.5 w-3.5" />
              {unread > 0 && (
                <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-accent" />
              )}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[300px] p-0">
            <div className="flex items-center justify-between border-b border-border px-3 py-2">
              <span className="text-[12px] font-medium text-text-primary">
                Notifications
              </span>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-text-muted">{unread} unread</span>
                {unread > 0 && (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="text-[10px] text-accent hover:underline"
                  >
                    Mark all read
                  </button>
                )}
              </div>
            </div>
            <div className="max-h-[280px] overflow-y-auto py-1">
              {notifications.map((notification) => {
                const unreadItem = !notification.readAt;
                return (
                  <button
                    key={notification.id}
                    type="button"
                    data-testid={`notification-${notification.id}`}
                    onClick={() => unreadItem && void markRead(notification.id)}
                    className="flex w-full gap-2 px-3 py-2 text-left transition-colors duration-[140ms] hover:bg-surface-hover"
                  >
                    <span
                      className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${unreadItem ? "bg-accent" : "bg-border-strong"}`}
                    />
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] font-medium text-text-primary">
                        {notification.title}
                      </span>
                      <span className="block truncate text-[11px] text-text-muted">{notification.message}</span>
                      <span className="mt-0.5 block text-[10px] text-text-muted">
                        {new Date(notification.createdAt).toLocaleString()}
                      </span>
                    </span>
                  </button>
                );
              })}
              {notifications.length === 0 && (
                <p className="px-3 py-4 text-center text-[11px] text-text-muted">No notifications yet.</p>
              )}
            </div>
          </DropdownMenuContent>
        </DropdownMenu>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              data-testid="user-menu-trigger"
              className="ml-1 flex items-center gap-2 rounded-md p-0.5 pr-1.5 transition-colors duration-[140ms] hover:bg-surface-hover"
            >
              <Avatar name={profile.name} src={profile.avatarUrl} size="md" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-[220px]">
            <DropdownMenuLabel>{profile.email}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <Link href="/settings" data-testid="user-menu-profile">
                Profile settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings">Appearance</Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/growth">Growth tracker</Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <button
                type="button"
                onClick={() => void logout()}
                disabled={logoutPending}
                data-testid="user-menu-logout"
              >
                {logoutPending ? "Logging out…" : "Log out"}
              </button>
            </DropdownMenuItem>
            {logoutError && (
              <p role="alert" className="px-2 py-1 text-[11px] text-danger">
                {logoutError}
              </p>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
