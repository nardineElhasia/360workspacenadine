import { AppGate } from "@/components/app/app-gate";

/** Every signed-in page: session check, approval gate, role-based navigation. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
	return <AppGate>{children}</AppGate>;
}
