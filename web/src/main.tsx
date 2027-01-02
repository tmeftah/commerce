import { StrictMode } from "react";
import "@/lib/picture"; // first: it holds back the focus of a screen shown as a picture
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createBrowserRouter, RouterProvider } from "react-router";
import { Toaster } from "sonner";
import { AuthProvider } from "@/lib/auth";
import { installSequenceTracker } from "@/lib/hotkeys";
import { ConfirmProvider } from "@/components/ui/dialog";
import { AppMenu } from "@/components/app-menu";
import { App } from "./app";
import "./styles.css";

installSequenceTracker();

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } },
});

// a data router (rather than BrowserRouter) so that leaving a page can be held back; routes live in <App>
const router = createBrowserRouter([
  {
    path: "*",
    element: (
      <AuthProvider>
        <ConfirmProvider>
          <App />
          <AppMenu />
          <Toaster position="bottom-right" toastOptions={{ className: "!text-[13px] !rounded-lg !border-border !bg-panel !text-fg !shadow-pop" }} />
        </ConfirmProvider>
      </AuthProvider>
    ),
  },
]);

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  </StrictMode>,
);
