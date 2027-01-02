/**
 * MIT License
 *
 * Copyright (c) 2019-2025 Markus Sprunck (sprunck.markus@gmail.com)
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the 'Software'), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED 'AS IS', WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

import {eth} from 'web3';

const HASH = /^0x[0-9a-f]{64}$/i;

const QUANTITY = /^0x[0-9a-f]{1,13}$/i; // up to 52 bits, always a safe integer

const BYTES = /^0x([0-9a-f]{2})*$/i;

interface RawLog {
    blockNumber: string | null;
    transactionHash: string;
    logIndex: string;
    data: string;
    topics: string[];
}

interface EventAbi {
    name?: string;
    signature?: string;
    anonymous?: boolean;
    inputs?: { name: string; type: string; indexed?: boolean }[];
}

export interface DecodedEvent {
    event: string | undefined;
    blockNumber: number | undefined;
    transactionHash: string;
    logIndex: number;
    returnValues: Record<string, unknown>;
}

/**
 * Replaces the function getPastEvents of a web3 contract. The original formats and validates
 * each field of each log twice, which takes most of the time of a large scan. Here the raw logs
 * are requested and only the fields needed for the event table are checked and decoded.
 */
export class EventContract {

    private eventAbis: Map<string, EventAbi> | undefined;

    constructor(private contract: any) {
    }

    async getPastEvents(_eventName: 'allEvents', range: { fromBlock: number, toBlock: number }): Promise<DecodedEvent[]> {
        const logs: RawLog[] | null = await this.contract.requestManager.send({
            method: 'eth_getLogs',
            params: [{
                address: this.contract.options.address,
                fromBlock: '0x' + range.fromBlock.toString(16),
                toBlock: '0x' + range.toBlock.toString(16)
            }]
        });
        return (logs ?? []).map(log => this.decode(log));
    }

    private findEventAbi(topic: string): EventAbi | undefined {
        if (this.eventAbis === undefined) {
            this.eventAbis = new Map();
            for (const abi of this.contract.options.jsonInterface as EventAbi[]) {
                if (abi.signature && !this.eventAbis.has(abi.signature)) {
                    this.eventAbis.set(abi.signature, abi);
                }
            }
        }
        return this.eventAbis.get(topic);
    }

    /**
     * Logs are untrusted and the hash is rendered as html, so unexpected formats are rejected
     */
    private static validate(log: RawLog) {
        if (!HASH.test(log.transactionHash) || !QUANTITY.test(log.logIndex) || !BYTES.test(log.data)
            || (log.blockNumber !== null && !QUANTITY.test(log.blockNumber))
            || !Array.isArray(log.topics) || !log.topics.every(topic => HASH.test(topic))) {
            throw new Error('Invalid log received from provider');
        }
    }

    private decode(log: RawLog): DecodedEvent {
        EventContract.validate(log);

        const abi = this.findEventAbi(log.topics[0]);
        let inputs = abi?.inputs ?? [];
        let isAnonymous = !abi || !!abi.anonymous;

        // The same signature can be used with other indexed parameters, such logs can't be decoded
        const indexed = inputs.filter(input => input.indexed).length;
        if (!isAnonymous && indexed > 0 && log.topics.length !== indexed + 1) {
            isAnonymous = true;
            inputs = [];
        }

        return {
            event: abi?.name,
            blockNumber: log.blockNumber === null ? undefined : Number(log.blockNumber),
            transactionHash: log.transactionHash,
            logIndex: Number(log.logIndex),
            returnValues: inputs.length === 0 ? {} : eth.abi.decodeLog(
                inputs as any, log.data, isAnonymous ? log.topics : log.topics.slice(1))
        };
    }
}
