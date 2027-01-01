import { BookOpen, Megaphone, StickyNote } from "lucide-react";
import { Navigate } from "react-router";
import type { WebModule } from "../types";
import { MemoryPage } from "./memory";
import { NewsPage } from "./news";
import { HelpPage } from "./thread";

/** Pseudo-module always present: the handbook. Its content is in content/ and cases/, checked by api/src/handbook.test.ts. */
export const helpModule: WebModule = {
  id: "help",
  label: "Aide",
  nav: [], // opened from the bottom of the sidebar, see <HelpEntry>
  routes: [
    { path: "/help", element: <HelpPage /> },
    { path: "/help/a/:id", element: <HelpPage /> },
    { path: "/help/q/:id", element: <HelpPage /> },
    { path: "/help/cas/:id", element: <HelpPage /> },
    { path: "/help/messages/:id", element: <HelpPage /> },
    { path: "/help/memoire", element: <MemoryPage /> },
    { path: "/help/nouveautes", element: <NewsPage /> },
    // lists of before, kept in someone's bookmarks
    ...["/help/cas", "/help/messages", "/help/exemples"].map((path) => ({ path, element: <Navigate to="/help" replace /> })),
  ],
  commands: [
    { id: "help", label: "Poser une question", group: "Aller à", icon: BookOpen, to: "/help", keywords: "aide manuel help documentation guide comment faire support demander assistant exemple situation cas message erreur apprendre" },
    { id: "help-memory", label: "Mémoire : notes et rappels de l'équipe", group: "Aller à", icon: StickyNote, to: "/help/memoire", keywords: "aide note rappel penser equipe savoir" },
    { id: "help-news", label: "Nouveautés de l'application", group: "Aller à", icon: Megaphone, to: "/help/nouveautes", keywords: "aide version changelog mise a jour" },
  ],
};
