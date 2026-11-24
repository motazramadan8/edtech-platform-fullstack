import "@/i18n"; // first: sets the language before any module-level t() call runs
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Provider } from "react-redux";
import { RouterProvider } from "react-router-dom";
import { store } from "@/store";
import { router } from "@/router";
import { ConfirmProvider } from "@/components/lib/ConfirmDialog";
import "./index.css";
import { watchSessionAcrossTabs } from "@/lib/session";

watchSessionAcrossTabs();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Provider store={store}>
      <ConfirmProvider>
        <RouterProvider router={router} />
      </ConfirmProvider>
    </Provider>
  </StrictMode>
);
