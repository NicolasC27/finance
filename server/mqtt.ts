import { connect as tlsConnect, type TLSSocket } from 'node:tls';

/**
 * Minimal MQTT 3.1.1 client over TLS, Node built-ins only (the npm policy allows no new package).
 * Just what the Meross broker needs: CONNECT with a user and a password, SUBSCRIBE, PUBLISH at
 * QoS 0, PUBACK of the QoS 1 messages it sends back, PINGREQ to keep the line open. The packet
 * coding is pure and exported for the tests.
 */

export interface MqttPacket {
	/** Control packet type (high nibble of the first byte): 2 CONNACK, 3 PUBLISH, 9 SUBACK, 13 PINGRESP… */
	type: number;
	flags: number;
	body: Buffer;
}

export interface MqttMessage {
	topic: string;
	payload: Buffer;
}

const utf8 = (s: string) => {
	const b = Buffer.from(s, 'utf8');
	const len = Buffer.alloc(2);
	len.writeUInt16BE(b.length);
	return Buffer.concat([len, b]);
};

/** Remaining length as MQTT writes it: 7 bits per byte, high bit set while more bytes follow. */
export function encodeLength(n: number): Buffer {
	const out: number[] = [];
	do {
		let byte = n % 128;
		n = Math.floor(n / 128);
		if (n > 0) byte |= 0x80;
		out.push(byte);
	} while (n > 0);
	return Buffer.from(out);
}

const packet = (first: number, body: Buffer) => Buffer.concat([Buffer.from([first]), encodeLength(body.length), body]);

export function connectPacket(o: { clientId: string; username: string; password: string; keepAlive: number }): Buffer {
	const head = Buffer.concat([utf8('MQTT'), Buffer.from([4, 0xc2, (o.keepAlive >> 8) & 0xff, o.keepAlive & 0xff])]);
	return packet(0x10, Buffer.concat([head, utf8(o.clientId), utf8(o.username), utf8(o.password)]));
}

export function subscribePacket(id: number, topic: string, qos = 1): Buffer {
	return packet(0x82, Buffer.concat([Buffer.from([(id >> 8) & 0xff, id & 0xff]), utf8(topic), Buffer.from([qos])]));
}

export function publishPacket(topic: string, payload: Buffer | string): Buffer {
	return packet(0x30, Buffer.concat([utf8(topic), Buffer.isBuffer(payload) ? payload : Buffer.from(payload, 'utf8')]));
}

export const pubackPacket = (id: number): Buffer => Buffer.from([0x40, 2, (id >> 8) & 0xff, id & 0xff]);
export const pingPacket = (): Buffer => Buffer.from([0xc0, 0]);
export const disconnectPacket = (): Buffer => Buffer.from([0xe0, 0]);

/** Whole packets at the start of a stream buffer, and the bytes left for the next chunk. */
export function decodePackets(buf: Buffer): { packets: MqttPacket[]; rest: Buffer } {
	const packets: MqttPacket[] = [];
	let at = 0;
	while (at + 2 <= buf.length) {
		let len = 0;
		let mult = 1;
		let i = at + 1;
		let complete = false;
		for (; i < buf.length && i < at + 5; i++) {
			len += (buf[i]! & 0x7f) * mult;
			mult *= 128;
			if ((buf[i]! & 0x80) === 0) {
				complete = true;
				break;
			}
		}
		if (!complete || i + 1 + len > buf.length) break;
		packets.push({ type: buf[at]! >> 4, flags: buf[at]! & 0x0f, body: buf.subarray(i + 1, i + 1 + len) });
		at = i + 1 + len;
	}
	return { packets, rest: buf.subarray(at) };
}

/** Topic, payload and (QoS above 0) packet id of a PUBLISH body. */
export function readPublish(p: MqttPacket): MqttMessage & { id: number | null } {
	const topicLen = p.body.readUInt16BE(0);
	const topic = p.body.subarray(2, 2 + topicLen).toString('utf8');
	const qos = (p.flags >> 1) & 0x03;
	const id = qos > 0 ? p.body.readUInt16BE(2 + topicLen) : null;
	return { topic, payload: p.body.subarray(2 + topicLen + (qos > 0 ? 2 : 0)), id };
}

const CONNACK_REFUSALS: Record<number, string> = { 1: 'version refusée', 2: 'identifiant refusé', 3: 'service indisponible', 4: 'identifiants refusés', 5: 'accès non autorisé' };

export interface MqttOptions {
	host: string;
	port: number;
	clientId: string;
	username: string;
	password: string;
	topics: readonly string[];
	keepAlive?: number;
	timeoutMs?: number;
}

/** One TLS connection to a broker: `open()` resolves once connected and subscribed. */
export class MqttClient {
	private socket: TLSSocket | null = null;
	private buffer: Buffer = Buffer.alloc(0);
	private ping: ReturnType<typeof setInterval> | undefined;
	private nextId = 1;
	closed = false;

	private readonly o: MqttOptions;
	private readonly onMessage: (m: MqttMessage) => void;
	private readonly onClose: (error: Error | null) => void;

	constructor(o: MqttOptions, onMessage: (m: MqttMessage) => void, onClose: (error: Error | null) => void) {
		this.o = o;
		this.onMessage = onMessage;
		this.onClose = onClose;
	}

	open(): Promise<void> {
		const keepAlive = this.o.keepAlive ?? 30;
		return new Promise((resolve, reject) => {
			let pendingSubs = this.o.topics.length;
			let settled = false;
			const fail = (e: Error) => {
				if (!settled) {
					settled = true;
					reject(e);
				}
				this.close(e);
			};
			const timer = setTimeout(() => fail(new Error('Broker Meross sans réponse.')), this.o.timeoutMs ?? 10_000);
			const socket = tlsConnect({ host: this.o.host, port: this.o.port, servername: this.o.host });
			this.socket = socket;
			socket.on('secureConnect', () => socket.write(connectPacket({ clientId: this.o.clientId, username: this.o.username, password: this.o.password, keepAlive })));
			socket.on('error', (e) => fail(e));
			socket.on('close', () => fail(new Error('Connexion au broker Meross fermée.')));
			socket.on('data', (chunk: Buffer) => {
				const { packets, rest } = decodePackets(Buffer.concat([this.buffer, chunk]));
				this.buffer = rest;
				for (const p of packets) {
					if (p.type === 2) {
						const code = p.body[1] ?? 0;
						if (code !== 0) return fail(new Error(`Broker Meross : ${CONNACK_REFUSALS[code] ?? `refus ${code}`}.`));
						for (const t of this.o.topics) socket.write(subscribePacket(this.nextId++, t));
						if (pendingSubs === 0) done();
					} else if (p.type === 9) {
						if (--pendingSubs === 0) done();
					} else if (p.type === 3) {
						let m: ReturnType<typeof readPublish>;
						try {
							m = readPublish(p);
						} catch {
							continue;
						}
						if (m.id !== null) socket.write(pubackPacket(m.id));
						this.onMessage(m);
					}
				}
			});
			const done = () => {
				clearTimeout(timer);
				settled = true;
				this.ping = setInterval(() => this.socket?.write(pingPacket()), (keepAlive * 1000) / 2);
				resolve();
			};
		});
	}

	publish(topic: string, payload: string): void {
		if (!this.socket || this.closed) throw new Error('Connexion au broker Meross fermée.');
		this.socket.write(publishPacket(topic, payload));
	}

	close(error: Error | null = null): void {
		if (this.closed) return;
		this.closed = true;
		clearInterval(this.ping);
		if (this.socket && !this.socket.destroyed) {
			if (!error) this.socket.end(disconnectPacket());
			else this.socket.destroy();
		}
		this.onClose(error);
	}
}
