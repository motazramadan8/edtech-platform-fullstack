/**
 * Service paused (backend core.suspension): the staff dashboard is read-only. A write the server refused with
 * 403 `service_suspended` bumps `highlight`, and SuspendedBanner scrolls into view and says so (aria-live).
 * The listener lives in store/index.ts.
 */
import { createSlice } from "@reduxjs/toolkit";

const suspensionSlice = createSlice({
  name: "suspension",
  initialState: { highlight: 0 },
  reducers: {
    suspendedWriteRefused(state) {
      state.highlight += 1;
    },
  },
});

export const { suspendedWriteRefused } = suspensionSlice.actions;
export default suspensionSlice.reducer;
