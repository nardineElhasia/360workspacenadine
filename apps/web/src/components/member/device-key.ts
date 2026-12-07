/**
 * This phone's entry key. The ECDSA P-256 private key is generated in the browser as
 * non-extractable and kept in IndexedDB: it never leaves the device and cannot be read
 * back by scripts, only used to sign. The server stores the public key only.
 */
const DB_NAME = "360space-device";
const STORE = "keys";
const ALGORITHM = { name: "ECDSA", namedCurve: "P-256" } as const;
const SIGN_PREFIX = "360qr";
const TRAILING_PADDING = /[=]+$/;

export interface StoredDeviceKey {
	deviceId: string;
	privateKey: CryptoKey;
	userId: string;
}

export interface PublicJwk {
	crv: "P-256";
	kty: "EC";
	x: string;
	y: string;
}

export const cryptoSupported = () =>
	typeof window !== "undefined" &&
	Boolean(window.crypto?.subtle) &&
	typeof indexedDB !== "undefined";

function openDb(): Promise<IDBDatabase> {
	return new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () => {
			request.result.createObjectStore(STORE);
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
}

async function withStore<T>(
	mode: IDBTransactionMode,
	action: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
	const db = await openDb();
	try {
		return await new Promise<T>((resolve, reject) => {
			const request = action(db.transaction(STORE, mode).objectStore(STORE));
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => reject(request.error);
		});
	} finally {
		db.close();
	}
}

/** The key stored for this user on this browser, if any. */
export async function loadDeviceKey(userId: string) {
	const value = await withStore<StoredDeviceKey | undefined>(
		"readonly",
		(store) => store.get(userId)
	);
	return value ?? null;
}

export async function saveDeviceKey(value: StoredDeviceKey) {
	await withStore("readwrite", (store) => store.put(value, value.userId));
}

export async function forgetDeviceKey(userId: string) {
	await withStore("readwrite", (store) => store.delete(userId));
}

/** New key pair: private key non-extractable, public key exported as a JWK for enrollment. */
export async function generateDeviceKey() {
	const pair = await crypto.subtle.generateKey(ALGORITHM, false, [
		"sign",
		"verify",
	]);
	const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
	const publicJwk: PublicJwk = {
		crv: "P-256",
		kty: "EC",
		x: jwk.x ?? "",
		y: jwk.y ?? "",
	};
	return { privateKey: pair.privateKey, publicJwk };
}

const base64url = (buffer: ArrayBuffer) => {
	let binary = "";
	for (const byte of new Uint8Array(buffer)) {
		binary += String.fromCharCode(byte);
	}
	return btoa(binary)
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replace(TRAILING_PADDING, "");
};

/** Signs `360qr:<deviceId>:<timestamp>` (ECDSA SHA-256, raw r‖s, base64url) as the server verifies it. */
export async function signQrRequest(key: StoredDeviceKey, timestamp: number) {
	const message = new TextEncoder().encode(
		`${SIGN_PREFIX}:${key.deviceId}:${timestamp}`
	);
	const signature = await crypto.subtle.sign(
		{ hash: "SHA-256", name: "ECDSA" },
		key.privateKey,
		message
	);
	return base64url(signature);
}
