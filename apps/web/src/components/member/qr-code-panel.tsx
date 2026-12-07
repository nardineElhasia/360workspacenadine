"use client";

import { Button } from "@360workspacenadine/ui/components/button";
import { RefreshCw } from "lucide-react";
import QRCode from "qrcode";
import { useCallback, useEffect, useRef, useState } from "react";

import { qrText } from "@/app/(app)/qr/text";
import { ErrorNotice, LoadingBlock } from "@/components/app/ui";
import { ApiError, api, json, unwrap } from "@/lib/api";
import { useText } from "@/lib/i18n";
import { useOnline } from "@/lib/use-online";

import { type StoredDeviceKey, signQrRequest } from "./device-key";
import { useServerNow } from "./use-server-clock";

/** Ask for the next code this many seconds before the current one expires. */
const REFRESH_LEAD_SECONDS = 5;
const QR_SIZE = 280;

interface Issued {
	expiresAt: string;
	serverTime: string;
	token: string;
}

/**
 * Issues a signed, single-use entry token from the server and shows it as a QR code;
 * re-issues shortly before expiry while the page is visible and online.
 */
export function QrCodePanel({ deviceKey }: { deviceKey: StoredDeviceKey }) {
	const t = useText(qrText);
	const online = useOnline();
	const canvas = useRef<HTMLCanvasElement>(null);
	const lastTimestamp = useRef(0);
	const offset = useRef(0);
	const [issued, setIssued] = useState<Issued | null>(null);
	const [error, setError] = useState<unknown>(null);
	const [busy, setBusy] = useState(false);
	const [visible, setVisible] = useState(true);
	const now = useServerNow(issued?.serverTime);

	// One request at a time: the server refuses a timestamp older than the last accepted one,
	// so overlapping requests (e.g. effects run twice in development) would reject each other.
	const inFlight = useRef<boolean>(false);
	const issue = useCallback(async () => {
		if (inFlight.current) {
			return;
		}
		inFlight.current = true;
		setBusy(true);
		try {
			// Server clock estimate; strictly increasing so the server never sees a replay.
			const timestamp = Math.max(
				Date.now() + offset.current,
				lastTimestamp.current + 1
			);
			lastTimestamp.current = timestamp;
			const signature = await signQrRequest(deviceKey, timestamp);
			const result = await unwrap(
				api.access.qr.$post(
					{},
					json({ deviceId: deviceKey.deviceId, signature, timestamp })
				)
			);
			offset.current = new Date(result.serverTime).getTime() - Date.now();
			setIssued(result);
			setError(null);
		} catch (failure) {
			setError(failure);
			setIssued(null);
		} finally {
			inFlight.current = false;
			setBusy(false);
		}
	}, [deviceKey]);

	useEffect(() => {
		const onVisibility = () =>
			setVisible(document.visibilityState === "visible");
		document.addEventListener("visibilitychange", onVisibility);
		return () => document.removeEventListener("visibilitychange", onVisibility);
	}, []);

	const secondsLeft = issued
		? Math.max(
				0,
				Math.floor((new Date(issued.expiresAt).getTime() - now) / 1000)
			)
		: 0;
	const due = !issued || secondsLeft <= REFRESH_LEAD_SECONDS;

	useEffect(() => {
		if (online && visible && due && !busy && !error) {
			issue().catch(() => undefined);
		}
	}, [busy, due, error, issue, online, visible]);

	useEffect(() => {
		if (issued && canvas.current) {
			QRCode.toCanvas(canvas.current, issued.token, {
				errorCorrectionLevel: "M",
				margin: 2,
				width: QR_SIZE,
			}).catch((failure: unknown) => setError(failure));
		}
	}, [issued]);

	if (!online) {
		return (
			<p className="text-sm" data-testid="qr-offline" role="status">
				{t.offline}
			</p>
		);
	}
	const unauthenticated = error instanceof ApiError && error.status === 401;
	return (
		<div className="flex flex-col items-center gap-3">
			{error ? (
				<div className="w-full space-y-2">
					<ErrorNotice error={error} onRetry={() => setError(null)} />
					{unauthenticated ? (
						<p className="text-muted-foreground text-xs">{t.clockHint}</p>
					) : null}
				</div>
			) : null}
			{issued ? (
				<>
					<canvas
						aria-label={t.code}
						className="max-w-full border bg-white"
						data-testid="qr-canvas"
						height={QR_SIZE}
						ref={canvas}
						role="img"
						width={QR_SIZE}
					/>
					<p
						className="text-muted-foreground text-sm tabular-nums"
						data-testid="qr-countdown"
					>
						{visible ? t.refreshesIn(String(secondsLeft)) : t.paused}
					</p>
					<Button
						disabled={busy}
						onClick={() => issue()}
						size="sm"
						variant="outline"
					>
						<RefreshCw aria-hidden />
						{t.refreshNow}
					</Button>
				</>
			) : null}
			{issued || error ? null : (
				<div className="w-full">
					<p className="mb-2 text-sm">{t.issuing}</p>
					<LoadingBlock rows={2} />
				</div>
			)}
		</div>
	);
}
