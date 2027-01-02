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

import {UtilsService} from './utils.service';
import {Injectable} from '@angular/core';
import {ProviderService} from './provider.service';
import {ActivatedRoute} from '@angular/router';
import {EthEvent, EventData} from '../models/event';
import {EventContract} from './event-contract';
import * as pako from 'pako';
import blockies from 'blockies';

function escapeHtml(text: string): string {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Upper bound for the encoded ABI taken from the URL (protects against oversized/compression-bomb input)
const MAX_ABI_INPUT_LENGTH = 200_000;

// Upper bound for the decompressed ABI; decompression is aborted as soon as it is exceeded
const MAX_ABI_OUTPUT_LENGTH = 2_000_000;

class AbiTooLargeError extends Error {
}


/**
 * Global constants and message texts
 */

const TIMER_FETCH_EVENTS = 2000;

const TIMER_FETCH_BLOCK_NUMBER = 1000;

// Maximum number of blocks per request
const LIMIT_BLOCK_MAX = 10_000;

// Maximum number of event requests at the same time, further requests wait in a queue
const MAX_PARALLEL_REQUESTS = 5;

// Failed block ranges are retried with a growing delay and in small batches
const RETRY_DELAY_MIN = 2000;

const RETRY_DELAY_MAX = 60000;

const RETRY_BATCH_SIZE = 10;

type BlockRange = [start: number, end: number];

/**
 * The class Reader manages the connection and loads events. With two timers
 * the current block number is loaded and all new events. The configuration is completely
 * url encoded, so the current setting of provider, contract address and abi can be
 * bookmarked. Because the abi can be larger than the url allowed, it will be compressed
 * as parameter.
 */
@Injectable({
    providedIn: 'root'
})
export class Reader {

    // Event table
    public startInitial = '';
    public startBlock = '';
    public endBlock = '';
    public contract = '';
    public abi = '';
    public provider = '';
    public skipUpdate = false;
    public abiBase64Data = '';
    public runningJobs = 0;
    public callbackUpdateUI: any;
    private callbackRefresh: () => void = () => {};
    contractInstance: any = null;
    private imageCache = new Map<string, string>();
    private timestampCache = new Map<string, string>();
    private minerCache = new Map<string, string>();
    private isLoading = false;
    private isEndBlockNumberSet = false;
    private failedRanges: BlockRange[] = [];
    private retryDelay = RETRY_DELAY_MIN;
    private retryAt = 0;
    // Incremented when the configuration changes, so results of older requests can be ignored
    private generation = 0;
    private activeRequests = 0;
    // Counters of the current scan for the log
    private scanRequests = 0;
    private scanEvents = 0;
    private waitingRequests: (() => void)[] = [];
    private createContractAttempts = 0;
    private readonly maxCreateContractAttempts = 10;

    constructor(private route: ActivatedRoute, public entity: ProviderService) {


        this.startBlock = '0';
        this.startInitial = this.startBlock;

        this.route.queryParams.subscribe(params => {

            this.skipUpdate = true

            if (params['start'] && (params['start'] !== this.startInitial)) {
                this.startBlock = params['start'];
                this.startInitial = params['start'];
                this.skipUpdate = false
            }

            if (params['end'] && (params['end'] !== this.endBlock)) {
                this.endBlock = params['end'];
                this.skipUpdate = false
            }

            if (params['contract'] && (params['contract'] !== this.contract)) {
                this.contract = params['contract'];
                this.skipUpdate = false
            }

            if (params['abi'] && (params['abi'] !== this.abiBase64Data)) {
                this.abiBase64Data = params['abi'];
                this.skipUpdate = false
            }

            if (params['provider'] && (params['provider'] !== this.provider)) {
                this.provider = params['provider'];
                this.skipUpdate = false
            }

            if (!this.skipUpdate) {
                this.cancelLoading();
                this.startBlock = this.startInitial;
            }

            // Ensure provider is set before creating the contract instance
            this.entity.setProvider(this.provider);
            this.createActiveContract();
            this.fetchCurrentBlockNumber();
            this.fetchEvents();
        });

    }

    setUpdateCallback(callback: any) {
        this.callbackUpdateUI = callback;
    }

    /**
     * The callback is called when the view has to be redrawn without new events (there is no
     * zone.js, so Angular does not notice finished requests)
     */
    setRefreshCallback(callback: () => void) {
        this.callbackRefresh = callback;
    }

    private finishJob() {
        this.runningJobs -= 1;
        if (this.runningJobs === 0) {
            this.callbackRefresh(); // triggers the lazy loading of block data
        }
    }

    reset() {
        this.cancelLoading();
        EventData.clear();
        this.startBlock = this.startInitial;
        this.contractInstance = null;
    }

    /**
     * Forgets running and failed requests; results which arrive later are ignored
     */
    private cancelLoading() {
        this.generation++;
        this.isLoading = false;
        this.failedRanges = [];
        this.retryDelay = RETRY_DELAY_MIN;
        this.retryAt = 0;
        // Wake up waiting requests, they stop because of the new generation
        this.activeRequests = 0;
        this.waitingRequests.splice(0).forEach(wakeUp => wakeUp());
    }

    /**
     * Passes the slot of a finished request on to the next waiting one
     */
    private releaseRequestSlot(generation: number) {
        if (generation !== this.generation) {
            return; // slots have been reset by cancelLoading()
        }
        const next = this.waitingRequests.shift();
        if (next) {
            next();
        } else {
            this.activeRequests -= 1;
        }
    }

    setStartBlock(startBlock: string) {
        this.startBlock = startBlock;
    }

    setEndBlock(endBlock: string) {
        this.endBlock = endBlock;
    }

    setAbi(abi: string) {
        if (abi !== undefined) {
            this.abi = abi;
        }
        this.createActiveContract();
    }

    runLoadTable() {
        setTimeout(this.fetchCurrentBlockNumber.bind(this), 100);
        setTimeout(this.fetchEvents.bind(this), 200);

        setInterval(this.fetchCurrentBlockNumber.bind(this), TIMER_FETCH_BLOCK_NUMBER);
        setInterval(this.fetchEvents.bind(this), TIMER_FETCH_EVENTS);
    }

    fetchCurrentBlockNumber() {
        if (this.entity.isConnectionWorking()) {
            this.getCurrentBlockNumber();
        }
    }

    fetchEvents() {
        if (!this.skipUpdate && this.entity.isConnectionWorking()) {
            this.getPastEvents();
        }
    }

    /**
     * Decompresses gzip/zlib (auto-detected) or raw deflate data and stops when the
     * output exceeds the limit, so a compression bomb is never fully expanded.
     */
    private static decompress(data: Uint8Array, raw: boolean): string {
        const inflator = new pako.Inflate({to: 'string', raw});
        const chunks: string[] = [];
        let length = 0;
        inflator.onData = (chunk: unknown) => {
            const text = chunk as string;
            length += text.length;
            if (length > MAX_ABI_OUTPUT_LENGTH) {
                throw new AbiTooLargeError();
            }
            chunks.push(text);
        };
        inflator.push(data, true);
        if (inflator.err) {
            throw new Error(inflator.msg || 'Decompression failed');
        }
        return chunks.join('');
    }

    /**
     * Decodes a (URL-safe) base64 ABI that is either plain JSON, gzip, zlib or raw deflate
     * compressed. Returns an empty string if the data cannot be decoded.
     */
    private static decodeAbi(input: string): string {
        let base64 = input.trim().replace(/\s/g, '+').replace(/-/g, '+').replace(/_/g, '/');
        while (base64.length % 4 !== 0) {
            base64 += '=';
        }

        let text: string;
        try {
            text = atob(base64);
        } catch (e) {
            return '';
        }
        if (text.length === 0) {
            return '';
        }
        if (text.startsWith('{') || text.startsWith('[')) {
            return text;
        }

        const arr = Uint8Array.from(text, c => c.charCodeAt(0) & 0xff);
        const isGzip = arr[0] === 0x1f && arr[1] === 0x8b;
        for (const raw of [false, true]) {
            try {
                const out = Reader.decompress(arr, raw);
                if (out.length > 0) {
                    return (isGzip && !raw) ? Reader.normalizeJson(out) : out;
                }
            } catch (e) {
                if (e instanceof AbiTooLargeError) {
                    console.error('Decompressed ABI exceeds the maximum allowed length');
                    return '';
                }
                // try next format
            }
        }

        try {
            JSON.parse(text);
            return text;
        } catch (e) {
            return '';
        }
    }

    private static normalizeJson(text: string): string {
        try {
            return JSON.stringify(JSON.parse(text));
        } catch (e) {
            return text;
        }
    }

    /**
     * Creates the active contract based on the ABI and contract address
     *
     * The decoding of base64 is implemented here due historical reasons. The base64
     * encoding makes problems with urls send via email. Url length with hex encoding
     * is larger, but stable.
     *
     */
    createActiveContract() {
        if (this.abiBase64Data.length > MAX_ABI_INPUT_LENGTH) {
            console.error('ABI parameter exceeds the maximum allowed length');
            return;
        }
        if (this.abiBase64Data.length > 0) {
            const decoded = Reader.decodeAbi(this.abiBase64Data);
            if (!decoded) {
                this.abi = '';
                return;
            }
            this.abi = decoded;
        }

        if (
            this.contract &&
            this.contract.length > 0 &&
            this.abi &&
            this.abi.length > 0
        ) {
            try {
                if (!this.entity || !this.entity.web3 || !this.entity.web3.eth) {
                    // If provider isn't ready yet, schedule a retry (avoid immediate TypeError)
                    if (this.createContractAttempts < this.maxCreateContractAttempts) {
                        this.createContractAttempts++;
                        console.warn(`Web3 provider not initialized yet; retrying createActiveContract (${this.createContractAttempts}/${this.maxCreateContractAttempts})`);
                        setTimeout(() => this.createActiveContract(), 500);
                    } else {
                        console.warn('Max attempts reached; cannot create contract instance.');
                        this.contractInstance = null;
                    }
                } else {
                    this.contractInstance = new EventContract(new this.entity.web3.eth.Contract(
                        JSON.parse(this.abi),
                        this.contract
                    ));
                    // reset attempts on success
                    this.createContractAttempts = 0;
                }
            } catch (e) {
                console.error('Error creating contract instance:', e);
                this.contractInstance = null;
            }
        }
    }

    setContractAddress(contact: string) {
        this.contract = contact;

        if (this.contract.length > 0 && this.abi.length > 0) {
            // `abi` is typed as string in this class, drop redundant typeof check
            if (this.entity && this.entity.web3 && this.entity.web3.eth) {
                this.contractInstance = new EventContract(new this.entity.web3.eth.Contract(JSON.parse(this.abi), this.contract));
            } else {
                console.warn('Web3 provider not initialized; cannot create contract instance in setContractAddress.');
                this.contractInstance = null;
            }
        }
    }

    /**
     * The current value is maybe not the lastBlock block number
     */
    getCurrentBlockNumber() {
        if (this.entity.isConnectionWorking() && !this.entity.isSyncing()) {
            this.entity.web3.eth.getBlockNumber().then((data: number) => {
                this.entity.currentBlock = data;
            });
        }
        return Number(this.entity.currentBlock);
    }

    /**
     * Get all past events for the current contract and stores the results in the class Web3Connection
     */
    getPastEvents() {

        this.createActiveContract();

        this.isEndBlockNumberSet = (this.endBlock.toUpperCase() !== 'LATEST');

        // Just in the case there is a valid contract and no other load is running
        if (this.contractInstance === null || this.isLoading) {
            return;
        }

        const retries = (Date.now() >= this.retryAt) ? this.failedRanges.splice(0, RETRY_BATCH_SIZE) : [];
        const ranges = [...retries];

        const start = parseInt(this.startBlock, 10);
        const currentBlock = this.getCurrentBlockNumber();
        const end = this.isEndBlockNumberSet ? parseInt(this.endBlock, 10) : currentBlock;
        const isRangeValid = start <= end;
        if (isRangeValid && !(start > currentBlock)) { // Wait till start block has been reached
            ranges.push([start, end]);
            // Failed parts are kept in failedRanges, so the start can always move on
            this.startBlock = '' + (end + 1);
        }

        if (ranges.length > 0) {
            void this.loadRanges(ranges, retries);
        } else if (this.isEndBlockNumberSet && !isRangeValid && this.failedRanges.length === 0) {
            this.skipUpdate = true; // nothing (left) to load
        }
    }

    /**
     * Loads all ranges and blocks further loads until every request has finished
     */
    private async loadRanges(ranges: BlockRange[], retries: BlockRange[]) {
        const generation = this.generation;
        const failedBefore = this.failedRanges.length;
        this.isLoading = true;
        this.scanRequests = 0;
        this.scanEvents = 0;
        const startTime = performance.now();

        await Promise.all(ranges.map(([start, end]) => this.readEventsRange(start, end, this)));

        if (generation !== this.generation) {
            return; // cancelled, a newer load may be running
        }
        this.isLoading = false;

        console.debug('Scan ' + ranges.map(([start, end]) => '[' + start + '..' + end + ']').join(' ')
            + ' finished: ' + this.scanRequests + ' requests, ' + this.scanEvents + ' events, '
            + this.failedRanges.length + ' ranges to retry, '
            + ((performance.now() - startTime) / 1000).toFixed(1) + ' s');

        if (this.failedRanges.length === 0) {
            this.retryDelay = RETRY_DELAY_MIN;
            if (this.isEndBlockNumberSet) {
                this.skipUpdate = true;
            }
        } else if (retries.length > 0 || failedBefore === 0) {
            // back off while all retries keep failing, start over after progress
            const isStillFailing = retries.length > 0 && retries.every(
                ([start]) => this.failedRanges.some(([failedStart]) => failedStart === start));
            this.retryDelay = isStillFailing ? Math.min(this.retryDelay * 2, RETRY_DELAY_MAX) : RETRY_DELAY_MIN;
            this.retryAt = Date.now() + this.retryDelay;
        }
    }

    /**
     * Block data is loaded lazily, but not before all event jobs are finished
     */
    public getCachedTimestamp(blockNumber: string) {
        if (this.timestampCache.has(blockNumber)) {
            return this.timestampCache.get(blockNumber);
        } else if (this.runningJobs === 0) {
            this.timestampCache.set(blockNumber, 'load...');
            if (this.entity && this.entity.web3 && this.entity.web3.eth) {
                this.entity.web3.eth.getBlock(blockNumber, false)
                    .then((block: any) => {
                        this.timestampCache.set(blockNumber, UtilsService.convertTimestamp(block.timestamp));
                        this.minerCache.set(blockNumber, UtilsService.truncate(block.miner, 12));
                        console.debug('lazy load block data -> ', blockNumber, this.timestampCache.get(blockNumber));
                        this.callbackRefresh();
                    }).catch((err: any) => {
                    console.error('Error loading block data for timestamp cache:', err);
                    this.timestampCache.set(blockNumber, 'n.a.');
                    this.minerCache.set(blockNumber, 'n.a.');
                    this.callbackRefresh();
                });
            } else {
                console.warn('Web3 not available for getCachedTimestamp');
                this.timestampCache.set(blockNumber, 'n.a.');
            }
        }
        return '';
    }

    public getCachedMiner(blockNumber: string) {
        if (this.minerCache.has(blockNumber)) {
            return this.minerCache.get(blockNumber);
        } else if (this.runningJobs === 0) {
            this.minerCache.set(blockNumber, 'load...');
            this.getCachedTimestamp(blockNumber);
        }
        return '';
    }

    /**
     * Reads the events of a block range. The promise never rejects: ranges which could
     * not be loaded are added to failedRanges.
     */
    async readEventsRange(start: number, end: number, that: this): Promise<void> {

        if (that.isBlockLimitExceeded(start, end)) {
            const requests: Promise<void>[] = [];
            for (let from = start; from <= end; from += LIMIT_BLOCK_MAX) {
                requests.push(this.readEventsRange(from, Math.min(from + LIMIT_BLOCK_MAX - 1, end), that));
            }
            console.debug('Block limit exceeded [' + start + '..' + end + '] -> ' + requests.length + ' requests');
            await Promise.all(requests);
            return;
        }

        const generation = this.generation;

        // Start new job
        this.runningJobs += 1;

        if (this.activeRequests < MAX_PARALLEL_REQUESTS) {
            this.activeRequests += 1;
        } else {
            await new Promise<void>(resolve => this.waitingRequests.push(resolve));
            if (generation !== this.generation) {
                this.finishJob();
                return;
            }
        }

        this.scanRequests += 1;
        let eventsList: any;
        try {
            eventsList = await this.contractInstance.getPastEvents('allEvents', {
                fromBlock: start,
                toBlock: end
            });
            this.finishJob();
            this.releaseRequestSlot(generation);
        } catch (error: any) {
            this.finishJob();
            this.releaseRequestSlot(generation);
            if (generation !== this.generation) {
                return;
            }
            console.error('Error in allEvents: ' + error);
            if (error?.message === 'Returned error: query returned more than 10000 results'
                && (end > start)
            ) {
                // floor makes both halves smaller than the range, down to single blocks
                const middle = Math.floor((start + end) / 2);
                console.debug('Event limit exceeded [' + start + '..' + end + '] ->  [' + start + '..' + middle + '] ' + 'and [' + (middle + 1) + '..' + end + ']');
                await Promise.all([
                    this.readEventsRange(start, middle, that),
                    this.readEventsRange(middle + 1, end, that)
                ]);
            } else {
                this.failedRanges.push([start, end]);
            }
            return;
        }

        if (generation !== this.generation) {
            return; // contract, provider or range has changed in the meantime
        }

        try {
            this.scanEvents += eventsList.length;

            // Everything is ok so far, so proceed to parse event list
            console.debug('Load [' + start + '..' + end + '] -> number of imported events is ' + eventsList.length);
            for (const event in eventsList) {
                if (eventsList.hasOwnProperty(event)) {

                    // Prepare return values for this event
                    const returnValues = eventsList[event].returnValues;
                    let values = '';
                    for (const key in returnValues) {
                        if (returnValues.hasOwnProperty(key)) {
                            if (isNaN(parseInt(key, 10)) && (key !== '__length__')) {
                                // chain data is untrusted: escape before adding markup
                                values += '<b>' + escapeHtml(key.replace('_', '')) + ':</b></br>';
                                values += escapeHtml('' + returnValues[key]).replace('\n', '</br>').split(',').join('</br>') + '</br>';
                            }
                        }
                    }
                    const trxHash = eventsList[event].transactionHash;
                    const eventName = eventsList[event].event;
                    const blockNumber = eventsList[event].blockNumber;

                    if (typeof blockNumber !== 'undefined') {

                        // check if image is already in cache
                        if (!this.imageCache.has(eventName)) {
                            this.imageCache.set(eventName, blockies({
                                seed: eventName,
                                size: 8,
                                scale: 16
                            }).toDataURL());
                        }

                        // web3 v4 events have no 'id'; transactionHash + logIndex identifies a log uniquely
                        const eventId = blockNumber + '_' + trxHash + '_' + eventsList[event].logIndex
                        const img = this.imageCache.get(eventName) as string;
                        EventData.set(
                            eventId,
                            new EthEvent(
                                '' + eventName,
                                '' + blockNumber,
                                '' + trxHash,
                                '' + UtilsService.break(trxHash, 33), '',
                                '' + values, '', '',
                                img
                            )
                        );
                    }
                }
            }
            that.callbackUpdateUI();
        } catch (error) {
            // Loading was successful, so a retry would not help
            console.error('Error while processing events: ' + error);
        }
    }

    private isBlockLimitExceeded(start: number, end: number) {
        return (end - start + 1) > LIMIT_BLOCK_MAX;
    }
}
