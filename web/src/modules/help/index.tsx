import { BookOpen, FlaskConical, Megaphone, MessageSquareWarning } from "lucide-react";
import type { WebModule } from "../types";
import { ArticlePage, AssistantPage, HelpHome, MessagesPage, NewsPage, PracticePage } from "./pages";

/** Pseudo-module always present: the handbook. Its content is in content/, checked by api/src/handbook.test.ts. */
export const helpModule: WebModule = {
  id: "help",
  label: "Aide",
  nav: [], // opened from the bottom of the sidebar, see <HelpEntry>
  routes: [
    { path: "/help", element: <HelpHome /> },
    { path: "/help/a/:id", element: <ArticlePage /> },
    { path: "/help/q/:id", element: <AssistantPage /> },
    { path: "/help/exemples", element: <PracticePage /> },
    { path: "/help/messages", element: <MessagesPage /> },
    { path: "/help/messages/:id", element: <MessagesPage /> },
    { path: "/help/nouveautes", element: <NewsPage /> },
  ],
  commands: [
    { id: "help", label: "Aide et manuel", group: "Aller à", icon: BookOpen, to: "/help", keywords: "help documentation guide comment faire support" },
    { id: "help-practice", label: "S'entraîner sur des exemples", group: "Aller à", icon: FlaskConical, to: "/help/exemples", keywords: "aide demo simulateur apprendre formation" },
    { id: "help-messages", label: "Messages expliqués", group: "Aller à", icon: MessageSquareWarning, to: "/help/messages", keywords: "aide erreur refus bloque avertissement" },
    { id: "help-news", label: "Nouveautés de l'application", group: "Aller à", icon: Megaphone, to: "/help/nouveautes", keywords: "aide version changelog mise a jour" },
  ],
};
