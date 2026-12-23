"use client";

import React, { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BarChart3,
  BellRing,
  Building2,
  CalendarCheck2,
  CalendarDays,
  ChevronDown,
  Compass,
  Hash,
  LayoutDashboard,
  Layers,
  LogOut,
  Menu,
  Package,
  Settings,
  Trash2,
  TrendingUp,
  UserCircle,
  UserCog,
  Users,
  Wrench,
  X,
} from "lucide-react";
import { useAuth } from "./AuthProvider";
import { NotificationBell } from "./NotificationBell";
import { UserAvatar } from "./AvatarUpload";
import { SHELL_NAVIGATE_EVENT, ShellContext } from "./shellContext";
import { cn } from "@/lib/utils";

interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: number;
  permission?: string;
  /** Shown when the user has any of these permissions. */
  anyPermission?: string[];
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

export function AppShell({ children }: { children: React.ReactNode }) {
  const { user, loading, lookups, can, logout } = useAuth();
  const pathname = usePathname();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem("virtus.sidebarCollapsed") === "1");
    } catch {
      /* storage unavailable */
    }
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menuOpen]);

  if (loading || !user) {
    return (
      <div className="min-h-screen bg-[#F5F7FA] flex items-center justify-center">
        <div className="flex items-center gap-3 text-[13px] text-[#64748B]">
          <span className="w-2 h-2 rounded-full bg-[#FF2224] animate-ping" />
          Loading VirtusMS workspace...
        </div>
      </div>
    );
  }

  const toggleSidebar = () => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setMobileOpen((v) => !v);
      return;
    }
    setCollapsed((v) => {
      try {
        localStorage.setItem("virtus.sidebarCollapsed", v ? "0" : "1");
      } catch {
        /* storage unavailable */
      }
      return !v;
    });
  };

  const sections: NavSection[] = [
    {
      items: [
        { label: "Dashboard", href: "/", icon: LayoutDashboard, permission: "dashboard:read" },
        { label: "Corrective", href: "/corrective", icon: Wrench, badge: lookups?.badges.corrective, permission: "maintenance:read" },
        { label: "Preventive", href: "/preventive", icon: CalendarCheck2, badge: lookups?.badges.preventive, permission: "maintenance:read" },
        { label: "Pipeline", href: "/pipeline", icon: TrendingUp, badge: lookups?.badges.pipeline, permission: "pipeline:read" },
        { label: "Implementations", href: "/implementations", icon: Layers, permission: "delivery:read" },
        { label: "POC Status", href: "/poc", icon: Compass, permission: "delivery:read" },
        { label: "Customers & Partners", href: "/customers", icon: Building2, permission: "customers:read" },
        { label: "Service Numbers", href: "/services", icon: Hash, permission: "services:read" },
        { label: "Products & Solutions", href: "/products", icon: Package, permission: "products:read" },
        { label: "Events & Alerts", href: "/events", icon: BellRing, badge: lookups?.badges.events, permission: "events:read" },
        { label: "Reports", href: "/reports", icon: BarChart3, permission: "reports:read" },
      ],
    },
    {
      title: "Administration",
      items: [
        { label: "User Management", href: "/team", icon: UserCog, permission: "users:read" },
        { label: "Settings", href: "/settings", icon: Settings, permission: "settings:manage" },
        {
          label: "Recycle Bin",
          href: "/recycle-bin",
          icon: Trash2,
          anyPermission: [
            "maintenance:delete",
            "delivery:delete",
            "pipeline:delete",
            "customers:delete",
            "services:delete",
            "products:delete",
            "events:delete",
          ],
        },
      ],
    },
  ];

  const isActive = (href: string) => (href === "/" ? pathname === "/" : pathname.startsWith(href));
  /** The sidebar entry of this page: full-page records show it as their way back ("← Service Numbers"). */
  const section = sections.flatMap((s) => s.items).find((item) => isActive(item.href))?.label ?? null;
  /** A link was clicked: a record open on this page closes (the same page stays mounted). */
  const announceNavigation = () => window.dispatchEvent(new Event(SHELL_NAVIGATE_EVENT));

  const renderNav = (compact: boolean) =>
    sections.map((section, si) => {
      const items = section.items.filter(
        (item) => (!item.permission || can(item.permission)) && (!item.anyPermission || item.anyPermission.some(can))
      );
      if (items.length === 0) return null;
      return (
        <div key={si} className={si > 0 ? "mt-6" : ""}>
          {section.title &&
            (compact ? (
              <div className="mx-auto mb-2 w-6 border-t border-white/15" />
            ) : (
              <div className="px-3 mb-2 text-[11px] font-semibold tracking-[0.12em] uppercase text-white/50">
                {section.title}
              </div>
            ))}
          <nav className="space-y-0.5">
            {items.map((item) => {
              const Icon = item.icon;
              const active = isActive(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  title={compact ? item.label : undefined}
                  onClick={() => {
                    setMobileOpen(false);
                    announceNavigation();
                  }}
                  className={cn(
                    "relative flex items-center gap-3 rounded-md text-[13.5px] transition-colors",
                    compact ? "justify-center h-10" : "px-3 py-2.5",
                    active
                      ? "bg-white/[0.14] text-white font-medium"
                      : "text-white/75 hover:bg-white/[0.06] hover:text-white"
                  )}
                >
                  {active && <span className="absolute left-0 top-2 bottom-2 w-[3px] rounded-r bg-[#FF2224]" />}
                  <Icon className="w-[18px] h-[18px] shrink-0 stroke-[1.75]" />
                  {!compact && <span className="flex-1 truncate">{item.label}</span>}
                  {!compact && typeof item.badge === "number" && item.badge > 0 && (
                    <span className="px-1.5 min-w-[20px] text-center py-0.5 text-[11px] font-medium rounded-full bg-white/15 text-white tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>
        </div>
      );
    });

  return (
    <ShellContext.Provider value={{ section }}>
    <div
      className="min-h-screen bg-[#F5F7FA] text-[#0F172A]"
      // Where the content area starts on wide screens (full-page records sit beside the sidebar).
      style={{ "--shell-left": collapsed ? "68px" : "248px" } as React.CSSProperties}
    >
      {/* Top bar */}
      <header className="fixed top-0 inset-x-0 z-30 h-14 bg-white text-[#2B3036] border-b border-[#D9DEE3] flex items-center justify-between pl-3 pr-3 sm:pr-5">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={toggleSidebar}
            aria-label="Toggle navigation"
            className="w-10 h-10 rounded-md flex items-center justify-center text-[#4B5563] hover:bg-[#EEF1F4] hover:text-[#2B3036]"
          >
            <Menu className="w-5 h-5" />
          </button>
          <Link href="/" onClick={announceNavigation} className="flex items-center min-w-0" aria-label="Virtus home">
            <Image
              src="/images/virtus-logo-full.png"
              alt="Virtus — a member of CTI Group"
              width={560}
              height={193}
              priority
              className="h-9 w-auto object-contain"
            />
          </Link>
        </div>

        <div className="flex items-center gap-1 sm:gap-2">
          {can("events:read") && (
            <Link href="/events" onClick={announceNavigation} title="Event schedule" className="hidden sm:flex w-10 h-10 rounded-md items-center justify-center text-[#4B5563] hover:bg-[#EEF1F4] hover:text-[#1668AC]">
              <CalendarDays className="w-5 h-5" />
            </Link>
          )}
          {can("users:read") && (
            <Link href="/team" onClick={announceNavigation} title="User Management" className="hidden sm:flex w-10 h-10 rounded-md items-center justify-center text-[#4B5563] hover:bg-[#EEF1F4] hover:text-[#1668AC]">
              <Users className="w-5 h-5" />
            </Link>
          )}
          {(can("maintenance:read") || can("delivery:read") || can("services:read")) && <NotificationBell />}

          <div className="relative ml-1" ref={menuRef}>
            <button
              onClick={() => setMenuOpen((v) => !v)}
              aria-expanded={menuOpen}
              className="flex items-center gap-2.5 h-10 pl-1.5 pr-2.5 rounded-md border border-[#C9D0D7] hover:bg-[#EEF1F4]"
            >
              <UserAvatar
                id={user.id}
                name={user.name}
                avatarColor={user.avatarColor}
                hasAvatar={user.hasAvatar}
                updatedAt={user.updatedAt}
                size="sm"
              />
              <span className="hidden md:block text-left leading-tight max-w-[160px]">
                <span className="block text-[12.5px] font-medium truncate">{user.name}</span>
                <span className="block text-[10.5px] text-[#6B7280] truncate">{user.roleName}</span>
              </span>
              <ChevronDown className="w-4 h-4 text-[#6B7280]" />
            </button>
            {menuOpen && (
              <div className="absolute right-0 mt-2 w-56 rounded-lg overflow-hidden border border-[#E2E8F0] bg-white text-[#0F172A] shadow-lg py-1.5 z-40">
                <div className="px-3.5 py-2 border-b border-[#F1F5F9]">
                  <div className="text-[13px] font-medium truncate">{user.name}</div>
                  <div className="text-[11.5px] text-[#64748B] truncate">{user.email}</div>
                </div>
                <Link
                  href="/profile"
                  onClick={() => {
                    setMenuOpen(false);
                    announceNavigation();
                  }}
                  className="flex items-center gap-2 px-3.5 py-2 text-[13px] hover:bg-[#F8FAFC]">
                  <UserCircle className="w-4 h-4 text-[#64748B]" /> Profile Settings
                </Link>
                <button
                  onClick={() => void logout()}
                  className="w-full flex items-center gap-2 px-3.5 py-2 text-[13px] text-[#DC2626] hover:bg-[#FEF2F2]"
                >
                  <LogOut className="w-4 h-4" /> Sign Out
                </button>
              </div>
            )}
          </div>
        </div>
      </header>

      {/* Desktop sidebar */}
      <aside
        className={cn(
          "hidden lg:block fixed top-14 bottom-0 left-0 z-20 bg-[#0D3461] overflow-y-auto transition-[width] duration-200",
          collapsed ? "w-[68px] px-2.5 py-4" : "w-[248px] px-3 py-5"
        )}
      >
        {renderNav(collapsed)}
      </aside>

      {/* Mobile drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setMobileOpen(false)} />
          <aside className="absolute top-0 bottom-0 left-0 w-[264px] max-w-[84vw] flex flex-col bg-[#0D3461] shadow-xl">
            <div className="h-14 shrink-0 bg-white border-b border-[#D9DEE3] px-4 flex items-center justify-between gap-2">
              <Link
                href="/"
                onClick={() => {
                  setMobileOpen(false);
                  announceNavigation();
                }}
                className="flex items-center min-w-0"
                aria-label="Virtus home"
              >
                <Image
                  src="/images/virtus-logo-full.png"
                  alt="Virtus — a member of CTI Group"
                  width={560}
                  height={193}
                  className="h-9 w-auto object-contain"
                />
              </Link>
              <button
                onClick={() => setMobileOpen(false)}
                aria-label="Close navigation"
                className="w-9 h-9 rounded-md flex items-center justify-center text-[#4B5563] hover:bg-[#EEF1F4] hover:text-[#2B3036] shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-4">{renderNav(false)}</div>
          </aside>
        </div>
      )}

      {/* Main */}
      <div className={cn("pt-14 transition-[padding] duration-200", collapsed ? "lg:pl-[68px]" : "lg:pl-[248px]")}>
        <main className="min-w-0 flex flex-col min-h-[calc(100vh-3.5rem)]">{children}</main>
      </div>
    </div>
    </ShellContext.Provider>
  );
}
