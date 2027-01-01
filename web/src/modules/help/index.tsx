import { BookOpen, FlaskConical, Footprints, Megaphone, MessageSquareWarning, StickyNote } from "lucide-react";
import type { WebModule } from "../types";
import { ArticlePage, AssistantPage, HelpHome, MessagesPage, NewsPage, PracticePage } from "./pages";
import { CasePage, CasesPage, MemoryPage } from "./pages-brain";

/** Pseudo-module always present: the handbook. Its content is in content/, checked by api/src/handbook.test.ts. */
export const helpModule: WebModule = {
  id: "help",
  label: "Aide",
  nav: [], // opened from the bottom of the sidebar, see <HelpEntry>
  routes: [
    { path: "/help", element: <HelpHome /> },
    { path: "/help/a/:id", element: <ArticlePage /> },
    { path: "/help/q/:id", element: <AssistantPage /> },
    { path: "/help/cas", element: <CasesPage /> },
    { path: "/help/cas/:id", element: <CasePage /> },
    { path: "/help/memoire", element: <MemoryPage /> },
    { path: "/help/exemples", element: <PracticePage /> },
    { path: "/help/messages", element: <MessagesPage /> },
    { path: "/help/messages/:id", element: <MessagesPage /> },
    { path: "/help/nouveautes", element: <NewsPage /> },
  ],
  commands: [
    { id: "help", label: "Poser une question", group: "Aller à", icon: BookOpen, to: "/help", keywords: "aide manuel help documentation guide comment faire support demander assistant" },
    { id: "help-cases", label: "Situations : que faire quand…", group: "Aller à", icon: Footprints, to: "/help/cas", keywords: "aide exemple cas reel probleme comptabilite" },
    { id: "help-memory", label: "Mémoire : notes et rappels de l'équipe", group: "Aller à", icon: StickyNote, to: "/help/memoire", keywords: "aide note rappel penser equipe savoir" },
    { id: "help-practice", label: "S'entraîner sur des exemples", group: "Aller à", icon: FlaskConical, to: "/help/exemples", keywords: "aide demo simulateur apprendre formation" },
    { id: "help-messages", label: "Messages expliqués", group: "Aller à", icon: MessageSquareWarning, to: "/help/messages", keywords: "aide erreur refus bloque avertissement" },
    { id: "help-news", label: "Nouveautés de l'application", group: "Aller à", icon: Megaphone, to: "/help/nouveautes", keywords: "aide version changelog mise a jour" },
  ],
};
