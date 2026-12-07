import { createContext, useContext, useEffect, useState } from 'react';

const SidebarCtx = createContext(null);

export function SidebarProvider({ children }) {
  const [menu, setMenu] = useState(null);
  return (
    <SidebarCtx.Provider value={{ menu, setMenu }}>
      {children}
    </SidebarCtx.Provider>
  );
}

export function useSidebarMenu() {
  return useContext(SidebarCtx);
}

export function useRegisterSidebar(title, items, activeKey, onSelect) {
  const ctx = useContext(SidebarCtx);
  useEffect(() => {
    if (!ctx) return;
    ctx.setMenu(items?.length ? { title, items, activeKey, onSelect } : null);
  }, [title, activeKey, JSON.stringify((items || []).map(i => `${i.key}:${i.label}`))]);

  useEffect(() => {
    return () => ctx?.setMenu(null);
  }, []);
}
