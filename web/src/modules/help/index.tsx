import { BookOpen, Megaphone, StickyNote } from "lucide-react";
import { Navigate } from "react-router";
import { page } from "@/lib/pages";
import type { WebModule } from "../types";

const MemoryPage = page(() => import("./memory"), "MemoryPage");
const NewsPage = page(() => import("./news"), "NewsPage");
const ArticlePage = page(() => import("./pages"), "ArticlePage");
const AssistantPage = page(() => import("./pages"), "AssistantPage");
const CasePage = page(() => import("./pages"), "CasePage");
const ChapterPage = page(() => import("./pages"), "ChapterPage");
const CoverPage = page(() => import("./pages"), "CoverPage");
const MessagePage = page(() => import("./pages"), "MessagePage");

/** Pseudo-module always present: the handbook. Its content is in content/ and cases/, checked by api/src/handbook.test.ts. */
export const helpModule: WebModule = {
  id: "help",
  label: "Aide",
  nav: [], // opened from the bottom of the sidebar, see <HelpEntry>
  routes: [
    { path: "/help", element: <CoverPage /> },
    { path: "/help/c/:id", element: <ChapterPage /> },
    { path: "/help/a/:id", element: <ArticlePage /> },
    { path: "/help/q/:id", element: <AssistantPage /> },
    { path: "/help/cas/:id", element: <CasePage /> },
    { path: "/help/messages/:id", element: <MessagePage /> },
    { path: "/help/memoire", element: <MemoryPage /> },
    { path: "/help/nouveautes", element: <NewsPage /> },
    // lists of before, kept in someone's bookmarks
    ...["/help/cas", "/help/messages", "/help/exemples"].map((path) => ({ path, element: <Navigate to="/help" replace /> })),
  ],
  commands: [
    { id: "help", label: "Aide : le manuel", group: "Aller à", icon: BookOpen, to: "/help", keywords: "aide manuel help documentation guide comment faire support demander assistant exemple situation cas message erreur apprendre" },
    { id: "help-memory", label: "Mémoire : notes et rappels de l'équipe", group: "Aller à", icon: StickyNote, to: "/help/memoire", keywords: "aide note rappel penser equipe savoir" },
    { id: "help-news", label: "Nouveautés de l'application", group: "Aller à", icon: Megaphone, to: "/help/nouveautes", keywords: "aide version changelog mise a jour" },
  ],
};
