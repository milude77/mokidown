import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export const PANEL_MIN_WIDTH = 300;
export const PANEL_MAX_WIDTH = 720;
export const PANEL_DEFAULT_WIDTH = 380;

const clampWidth = (value) =>
  Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Math.round(Number(value) || PANEL_DEFAULT_WIDTH)));

const usePluginPanelStore = create(
  persist(
    (set) => ({
      open: false,
      width: PANEL_DEFAULT_WIDTH,
      selectedKey: null,
      setOpen: (open) => set({ open: Boolean(open) }),
      toggle: () => set((state) => ({ open: !state.open })),
      setWidth: (width) => set({ width: clampWidth(width) }),
      select: (key) => set({ selectedKey: key || null }),
      reveal: (key) => set((state) => ({ open: true, selectedKey: key || state.selectedKey })),
    }),
    {
      name: 'mokidown:plugin-panel',
      partialize: (state) => ({ open: state.open, width: state.width, selectedKey: state.selectedKey }),
    },
  ),
);

export default usePluginPanelStore;
