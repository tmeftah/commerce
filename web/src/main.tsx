import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter } from "react-router";
import { Toaster } from "sonner";
import { AuthProvider } from "@/lib/auth";
import { installSequenceTracker } from "@/lib/hotkeys";
import { ConfirmProvider } from "@/components/ui/dialog";
import { App } from "./app";
import "./styles.css";

installSequenceTracker();

const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 15_000, refetchOnWindowFocus: false, retry: 1 } },
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <ConfirmProvider>
            <App />
            <Toaster position="bottom-right" toastOptions={{ className: "!text-[13px] !rounded-lg !border-border !bg-panel !text-fg !shadow-pop" }} />
          </ConfirmProvider>
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
