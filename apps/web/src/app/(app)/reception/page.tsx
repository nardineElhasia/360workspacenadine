"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { Input } from "@360workspacenadine/ui/components/input";
import { Camera, CameraOff, LogIn, LogOut } from "lucide-react";
import {
	type FormEvent,
	useCallback,
	useEffect,
	useRef,
	useState,
} from "react";
import { toast } from "sonner";

import {
	ConfirmButton,
	LinkButton,
	NativeSelect,
	PageHeader,
	Section,
	StatusBadge,
	TextInput,
} from "@/components/app/ui";
import { useDeviceKey } from "@/components/reception/offline-queue";
import {
	type Person,
	PersonPicker,
	StandingNote,
} from "@/components/reception/person-picker";
import { denyReason, receptionText } from "@/components/reception/text";
import { useManualAccess } from "@/components/reception/use-manual-access";
import { useOfflineSync } from "@/components/reception/use-offline-sync";
import { ApiError, api, json, unwrap } from "@/lib/api";
import { useFormat } from "@/lib/format";
import { useText } from "@/lib/i18n";
import { commonText } from "@/lib/messages/common";
import { useErrorText } from "@/lib/query";
import { useAppSession } from "@/lib/session";

import { deskText } from "./text";

const KEY_SUFFIX = 4;
const CAMERA_INTERVAL_MS = 400;
const RECENT_SCANS = 6;

interface ScanRecord {
	at: Date;
	id: number;
	reason?: string | null;
	result: "granted" | "denied";
}

interface BarcodeDetectorLike {
	detect: (source: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
}

type BarcodeDetectorCtor = new (options: {
	formats: string[];
}) => BarcodeDetectorLike;

const barcodeDetector = () =>
	(globalThis as { BarcodeDetector?: BarcodeDetectorCtor }).BarcodeDetector;

function ScannerSetup() {
	const t = useText(deskText);
	const c = useText(commonText);
	const [key, saveKey] = useDeviceKey();
	const [editing, setEditing] = useState(false);
	const onSubmit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		const value = new FormData(event.currentTarget).get("deviceKey");
		if (typeof value === "string" && value.trim()) {
			saveKey(value.trim());
			setEditing(false);
			toast.success(t.keySaved);
		}
	};
	return (
		<Section description={t.scannerHelp} title={t.scannerTitle}>
			<p className="mb-2 text-sm" data-testid="scanner-status">
				{key ? t.scannerConfigured(key.slice(-KEY_SUFFIX)) : t.scannerMissing}
			</p>
			{!key || editing ? (
				<form className="flex flex-wrap items-end gap-2" onSubmit={onSubmit}>
					<div className="min-w-64 flex-1">
						<TextInput
							autoComplete="off"
							label={t.deviceKey}
							name="deviceKey"
							required
							type="password"
						/>
					</div>
					<Button type="submit">{t.saveKey}</Button>
					{editing ? (
						<Button
							onClick={() => setEditing(false)}
							type="button"
							variant="outline"
						>
							{c.cancel}
						</Button>
					) : null}
				</form>
			) : (
				<div className="flex flex-wrap gap-2">
					<Button onClick={() => setEditing(true)} size="sm" variant="outline">
						{t.replaceKey}
					</Button>
					<ConfirmButton
						label={t.clearKey}
						onConfirm={() => {
							saveKey("");
							toast.success(t.keyCleared);
						}}
						title={t.clearKey}
						variant="destructive"
					/>
				</div>
			)}
		</Section>
	);
}

function CameraReader({ onCode }: { onCode: (code: string) => void }) {
	const t = useText(deskText);
	const videoRef = useRef<HTMLVideoElement>(null);
	const [active, setActive] = useState(false);
	const [problem, setProblem] = useState<string | null>(null);
	const Detector = barcodeDetector();

	useEffect(() => {
		if (!(active && Detector)) {
			return;
		}
		let stream: MediaStream | null = null;
		let timer: ReturnType<typeof setInterval> | undefined;
		let stopped = false;
		const detector = new Detector({ formats: ["qr_code"] });
		const scanFrame = async () => {
			const video = videoRef.current;
			if (!video) {
				return;
			}
			const codes = await detector.detect(video).catch(() => []);
			const code = codes[0]?.rawValue;
			if (code) {
				onCode(code);
				setActive(false);
			}
		};
		const start = async () => {
			try {
				stream = await navigator.mediaDevices.getUserMedia({
					video: { facingMode: "environment" },
				});
			} catch {
				setProblem(t.cameraDenied);
				setActive(false);
				return;
			}
			const video = videoRef.current;
			if (stopped || !video) {
				return;
			}
			video.srcObject = stream;
			await video.play().catch(() => undefined);
			timer = setInterval(() => {
				scanFrame().catch(() => undefined);
			}, CAMERA_INTERVAL_MS);
		};
		start().catch(() => undefined);
		return () => {
			stopped = true;
			clearInterval(timer);
			for (const track of stream?.getTracks() ?? []) {
				track.stop();
			}
		};
	}, [Detector, active, onCode, t.cameraDenied]);

	if (!Detector) {
		return (
			<p className="text-muted-foreground text-xs">{t.cameraUnavailable}</p>
		);
	}
	return (
		<div className="space-y-2">
			<Button
				onClick={() => {
					setProblem(null);
					setActive((value) => !value);
				}}
				size="sm"
				type="button"
				variant="outline"
			>
				{active ? <CameraOff aria-hidden /> : <Camera aria-hidden />}
				{active ? t.stopCamera : t.camera}
			</Button>
			{problem ? <p className="text-destructive text-xs">{problem}</p> : null}
			{active ? (
				<video
					className="aspect-video w-full max-w-sm border bg-black"
					muted
					playsInline
					ref={videoRef}
				/>
			) : null}
		</div>
	);
}

function ScanPanel() {
	const t = useText(deskText);
	const r = useText(receptionText);
	const f = useFormat();
	const errorText = useErrorText();
	const [key] = useDeviceKey();
	const [token, setToken] = useState("");
	const [direction, setDirection] = useState<"" | "entry" | "exit">("");
	const [busy, setBusy] = useState(false);
	const [directionError, setDirectionError] = useState(false);
	const [scans, setScans] = useState<ScanRecord[]>([]);
	const inputRef = useRef<HTMLInputElement>(null);

	const submit = useCallback(
		async (raw: string) => {
			const code = raw.trim();
			if (code === "" || key === "" || busy) {
				return;
			}
			setBusy(true);
			try {
				const body = direction ? { direction, token: code } : { token: code };
				const outcome = await unwrap(
					api.access.scan.$post(
						{},
						{
							...json(body),
							headers: {
								"Content-Type": "application/json",
								"X-Device-Key": key,
							},
						}
					)
				);
				setScans((list) =>
					[
						{
							at: new Date(),
							id: outcome.eventId,
							reason: outcome.reason,
							result: outcome.result,
						},
						...list,
					].slice(0, RECENT_SCANS)
				);
				setToken("");
				setDirectionError(false);
			} catch (error) {
				// A two-way access point needs the direction chosen at the desk.
				const needsDirection =
					error instanceof ApiError &&
					error.code === "VALIDATION" &&
					error.message.includes("direction is required");
				setDirectionError(needsDirection);
				toast.error(needsDirection ? t.directionRequired : errorText(error));
			} finally {
				setBusy(false);
				inputRef.current?.focus();
			}
		},
		[busy, direction, errorText, key, t.directionRequired]
	);

	return (
		<Section description={t.scanHelp} title={t.scanTitle}>
			{key ? null : (
				<p className="mb-2 text-amber-700 text-sm dark:text-amber-300">
					{t.scanNeedsKey}
				</p>
			)}
			<form
				className="flex flex-wrap items-end gap-2"
				onSubmit={(event) => {
					event.preventDefault();
					submit(token).catch(() => undefined);
				}}
			>
				<div className="min-w-56 flex-1 space-y-1.5">
					<label className="font-medium text-xs" htmlFor="scan-token">
						{t.token}
					</label>
					<Input
						autoComplete="off"
						data-testid="scan-token"
						disabled={!key}
						id="scan-token"
						onChange={(event) => setToken(event.target.value)}
						ref={inputRef}
						value={token}
					/>
				</div>
				<div className="space-y-1.5">
					<label className="font-medium text-xs" htmlFor="scan-direction">
						{t.direction}
					</label>
					<NativeSelect
						aria-describedby={
							directionError ? "scan-direction-error" : undefined
						}
						aria-invalid={directionError || undefined}
						disabled={!key}
						id="scan-direction"
						onChange={(event) => {
							setDirection(event.target.value as "" | "entry" | "exit");
							setDirectionError(false);
						}}
						value={direction}
					>
						<option value="">{t.directionAuto}</option>
						<option value="entry">{r.entry}</option>
						<option value="exit">{r.exit}</option>
					</NativeSelect>
					{directionError ? (
						<p
							className="max-w-56 text-destructive text-xs"
							data-field-error
							id="scan-direction-error"
							role="alert"
						>
							{t.directionRequired}
						</p>
					) : null}
				</div>
				<Button
					aria-busy={busy}
					disabled={!(key && token.trim()) || busy}
					type="submit"
				>
					{t.scan}
				</Button>
			</form>
			{key ? (
				<div className="mt-3">
					<CameraReader
						onCode={(code) => submit(code).catch(() => undefined)}
					/>
				</div>
			) : null}
			{scans.length > 0 ? (
				<div className="mt-4">
					<h3 className="mb-1 font-medium text-sm">{t.lastScans}</h3>
					<ul className="space-y-1" data-testid="scan-results">
						{scans.map((scan) => (
							<li
								className="flex flex-wrap items-center gap-2 text-sm"
								key={scan.id}
							>
								<StatusBadge
									tone={scan.result === "granted" ? "success" : "danger"}
								>
									{scan.result === "granted" ? r.granted : r.denied}
								</StatusBadge>
								<span>{f.time(scan.at)}</span>
								{scan.reason ? <span>{denyReason(r, scan.reason)}</span> : null}
							</li>
						))}
					</ul>
				</div>
			) : null}
		</Section>
	);
}

function ManualPanel() {
	const t = useText(deskText);
	const r = useText(receptionText);
	const session = useAppSession();
	const [person, setPerson] = useState<Person | null>(null);
	const { pending, record } = useManualAccess();
	// Uploads the offline queue as soon as the connection is back, on the desk screen too.
	const { queued } = useOfflineSync();
	const canEnter = session.can({ attendance: ["check-in"] });
	const canExit = session.can({ attendance: ["check-out"] });
	const act = (direction: "entry" | "exit") => {
		if (!person) {
			return;
		}
		record(person, direction)
			.then((outcome) => {
				if (outcome && outcome.result !== "denied") {
					setPerson(null);
				}
			})
			.catch(() => undefined);
	};
	return (
		<Section description={t.manualHelp} title={t.manualTitle}>
			<div className="space-y-3">
				<PersonPicker onChange={setPerson} value={person} />
				{person?.kind === "member" ? <StandingNote userId={person.id} /> : null}
				<div className="flex flex-wrap gap-2">
					{canEnter ? (
						<Button
							data-testid="manual-entry"
							disabled={!person || pending}
							onClick={() => act("entry")}
						>
							<LogIn aria-hidden />
							{r.recordEntry}
						</Button>
					) : null}
					{canExit ? (
						<Button
							data-testid="manual-exit"
							disabled={!person || pending}
							onClick={() => act("exit")}
							variant="outline"
						>
							<LogOut aria-hidden />
							{r.recordExit}
						</Button>
					) : null}
				</div>
				{queued > 0 ? (
					<div
						className="flex flex-wrap items-center gap-2 text-sm"
						data-testid="queued-count"
					>
						<StatusBadge tone="warning">{r.queued(queued)}</StatusBadge>
						<LinkButton href="/reception/offline" size="sm" variant="outline">
							{t.openQueue}
						</LinkButton>
					</div>
				) : null}
			</div>
		</Section>
	);
}

export default function ReceptionDesk() {
	const t = useText(deskText);
	return (
		<div>
			<PageHeader description={t.description} title={t.title} />
			<div className="grid gap-4 lg:grid-cols-2">
				<div>
					<ManualPanel />
				</div>
				<div>
					<ScanPanel />
					<ScannerSetup />
				</div>
			</div>
		</div>
	);
}
