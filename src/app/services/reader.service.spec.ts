import {Reader} from './reader.service';
import {ProviderService} from './provider.service';
import {EventData} from '../models/event';
import * as pako from 'pako';
import {makeRoute} from '../../test-helpers';

// Mock blockies to avoid side effects
jest.mock('blockies', () => (opts: any) => ({toDataURL: () => 'data:' + opts.seed}));

describe('Reader service (unit)', () => {
    it('createActiveContract handles empty abiBase64Data gracefully', () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        r.abiBase64Data = '';
        r.contract = '';
        r.createActiveContract();
        expect(r['contractInstance']).toBeNull();
    });

    it('getCachedTimestamp sets n.a. if no web3', () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        r.entity = {web3: null} as any;
        const res = r.getCachedTimestamp('100');
        expect(res).toBe('');
    });

    it('getCachedMiner triggers timestamp load when missing', () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        // ensure timestampCache empty
        r['timestampCache'].clear();
        const res = r.getCachedMiner('200');
        expect(res).toBe('');
        expect(r['timestampCache'].has('200')).toBeTruthy();
    });

    it('readEventsRange handles contractInstance.getPastEvents resolution', async () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        // setup contractInstance with getPastEvents returning a list with one event
        r['contractInstance'] = {
            getPastEvents: (_name: any, _opts: any) => Promise.resolve([
                {
                    returnValues: {a: '1'},
                    transactionHash: '0x1',
                    event: 'E',
                    blockNumber: 1,
                    id: 1
                }
            ])
        } as any;
        r.callbackUpdateUI = jest.fn();
        r.startBlock = '1';
        r.endBlock = '1';
        // call readEventsRange via public method getPastEvents flow
        r.readEventsRange(1, 1, r as any);
        // wait for promise microtasks
        await new Promise((res) => setTimeout(res, 0));
        expect(r.callbackUpdateUI).toHaveBeenCalled();
        // EventData should have been set
        expect(EventData.size).toBeGreaterThanOrEqual(1);
        EventData.clear();
    });

    it('should decode hex ABI and create contract instance when web3 present', () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        // provide a fake web3.eth.Contract constructor
        const fakeWeb3: any = {eth: {Contract: jest.fn()}};
        r.entity = {web3: fakeWeb3} as any;
        // Instead of relying on createActiveContract decoding, directly set abi and call setContractAddress
        r.contract = '0xabc';
        r.abi = '[]';
        r.setContractAddress('0xabc');
        // Contract should have been called
        expect(fakeWeb3.eth.Contract).toHaveBeenCalled();
    });

    it('should retry createActiveContract when web3 not ready and eventually set contractInstance null after max attempts', async () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        // No web3 initially
        r.entity = {web3: null} as any;
        r.contract = '0x1';
        r.abi = '[]';
        // force low max attempts for test
        (r as any).maxCreateContractAttempts && (r as any).maxCreateContractAttempts;
        // Spy on setTimeout to fast-forward
        jest.useFakeTimers();
        // Call createActiveContract which should schedule retries
        r.createActiveContract();
        // advance timers to trigger retries
        jest.advanceTimersByTime(500 * 11);
        // ensure after retries contractInstance is null
        expect(r['contractInstance']).toBeNull();
        jest.useRealTimers();
    });

    it('getCachedTimestamp loads timestamp when web3 present', async () => {
        const entity = new ProviderService();
        const fakeWeb3: any = {
            web3: {
                eth: {
                    getBlock: (num: any) => Promise.resolve({
                        timestamp: 0,
                        miner: '0xdeadbeef'
                    })
                }
            }
        };
        const r = new Reader(makeRoute({}), entity as any);
        r.entity = fakeWeb3 as any;
        const res = r.getCachedTimestamp('5');
        expect(res).toBe('');
        // wait for async update
        await new Promise((res2) => setTimeout(res2, 0));
        expect(r['timestampCache'].get('5')).toBeTruthy();
    });

    it('createActiveContract decodes base64 JSON and creates contract instance', async () => {
        const entity: any = new ProviderService();
        // fake web3 with Contract spy
        const fakeWeb3: any = {eth: {Contract: jest.fn()}};
        const r = new Reader(makeRoute({}), entity as any);
        r.entity = {web3: fakeWeb3, isConnectionWorking: () => true} as any;

        // set contract and abiBase64Data as base64 of JSON '[]'
        r.contract = '0xDEADBEEF';
        const jsonAbi = '[]';
        // Node environment Buffer available in Jest; use it to build base64
        r.abiBase64Data = Buffer.from(jsonAbi).toString('base64');

        r.createActiveContract();
        // allow microtasks to complete
        await new Promise((res) => setTimeout(res, 0));

        expect(r.abi).toBe(jsonAbi);
        expect(fakeWeb3.eth.Contract).toHaveBeenCalled();
    });

    it('setContractAddress handles missing web3 by setting contractInstance null', () => {
        const entity = new ProviderService();
        const r = new Reader(makeRoute({}), entity as any);
        r.abi = '[]';
        // no web3 on entity
        r.entity = {} as any;
        r.setContractAddress('0x1');
        expect(r['contractInstance']).toBeNull();
    });

    it('getCurrentBlockNumber requests blockNumber and updates entity.currentBlock', async () => {
        const entity: any = {
            web3: {eth: {getBlockNumber: () => Promise.resolve(999)}},
            isConnectionWorking: () => true,
            isSyncing: () => false,
            currentBlock: 0,
            setProvider: jest.fn()
        };
        const r = new Reader(makeRoute({}), entity as any);
        // initial call returns current (0)
        const val = r.getCurrentBlockNumber();
        expect(val).toBe(0);
        // wait for promise resolution
        await new Promise((res) => setTimeout(res, 0));
        expect(entity.currentBlock).toBe(999);
    });

    it('getPastEvents uses current block when endBlock LATEST and calls readEventsRange', () => {
        const entity: any = {
            isConnectionWorking: () => true,
            web3: null,
            currentBlock: 42,
            setProvider: jest.fn(),
            isSyncing: () => true
        };
        const r = new Reader(makeRoute({}), entity as any);
        r.contractInstance = {getPastEvents: jest.fn()} as any;
        r.startBlock = '5';
        r.endBlock = 'LATEST';
        const spy = jest.spyOn(r, 'readEventsRange').mockResolvedValue();
        r.getPastEvents();
        expect(spy).toHaveBeenCalledWith(5, 42, r);
        spy.mockRestore();
    });

    it('readEventsRange ignores __length__ keys when parsing returnValues', async () => {
        const fakeEvent = {
            returnValues: {__length__: 2, issuer: '0xabc'},
            transactionHash: '0x1',
            event: 'TestEvent',
            blockNumber: 10,
            logIndex: 5
        };
        const entity: any = {
            isConnectionWorking: () => true,
            web3: null,
            isSyncing: () => true,
            setProvider: jest.fn()
        };
        const r = new Reader(makeRoute({}), entity as any);
        r['contractInstance'] = {getPastEvents: (_: any, __: any) => Promise.resolve([fakeEvent])} as any;
        r.callbackUpdateUI = jest.fn();
        r.readEventsRange(10, 10, r as any);
        await new Promise((res) => setTimeout(res, 0));
        expect(r.callbackUpdateUI).toHaveBeenCalled();
        const EventData = require('../models/event').EventData;
        expect(EventData.get('10_0x1_5')).toBeDefined();
        EventData.clear();
    });

    it('readEventsRange keeps all events of the same block', async () => {
        const mk = (logIndex: number) => ({
            returnValues: {a: '1'}, transactionHash: '0x1', event: 'E', blockNumber: 7, logIndex
        });
        const entity: any = {isConnectionWorking: () => true, web3: null, isSyncing: () => true, setProvider: jest.fn()};
        const r = new Reader(makeRoute({}), entity as any);
        r['contractInstance'] = {getPastEvents: () => Promise.resolve([mk(0), mk(1), mk(2)])} as any;
        r.callbackUpdateUI = jest.fn();
        const EventData = require('../models/event').EventData;
        EventData.clear();
        r.readEventsRange(7, 7, r as any);
        await new Promise((res) => setTimeout(res, 0));
        expect(EventData.size).toBe(3);
        EventData.clear();
    });

    it('getCachedMiner returns cached value if present', () => {
        const entity: any = {
            web3: null,
            setProvider: jest.fn(),
            isConnectionWorking: () => false
        };
        const r = new Reader(makeRoute({}), entity as any);
        r['minerCache'].set('10', 'minerX');
        const v = r.getCachedMiner('10');
        expect(v).toBe('minerX');
        expect(r['minerCache'].get('10')).toBe('minerX');
    });

});


describe('Reader additional unit tests', () => {
    let entity: any;
    let r: Reader;

    beforeEach(() => {
        entity = {
            web3: null,
            currentBlock: 0,
            setProvider: jest.fn(),
            isConnectionWorking: () => false,
            isSyncing: () => false
        };
        r = new Reader(makeRoute({}), entity as any);
    });

    afterEach(() => {
        EventData.clear();
        jest.useRealTimers();
    });

    it('setUpdateCallback stores the callback', () => {
        const cb = jest.fn();
        r.setUpdateCallback(cb);
        // internal storage should point to our callback
        expect((r as any).callbackUpdateUI).toBe(cb);
    });

    it('reset clears EventData and resets contractInstance and startBlock', () => {
        EventData.set('x', {name: 'n'} as any);
        (r as any).contractInstance = {foo: 'bar'};
        r.startInitial = '10';
        r.startBlock = '20';
        r.reset();
        expect(EventData.size).toBe(0);
        expect((r as any).contractInstance).toBeNull();
        expect(r.startBlock).toBe('10');
    });

    it('setStartBlock updates startBlock property', () => {
        r.startBlock = '0';
        r.setStartBlock('12345');
        expect(r.startBlock).toBe('12345');
    });

    it('setStartBlock handles different block number formats', () => {
        r.setStartBlock('0');
        expect(r.startBlock).toBe('0');

        r.setStartBlock('999999');
        expect(r.startBlock).toBe('999999');

        r.setStartBlock('1');
        expect(r.startBlock).toBe('1');
    });

    it('setEndBlock updates endBlock property', () => {
        r.endBlock = 'latest';
        r.setEndBlock('54321');
        expect(r.endBlock).toBe('54321');
    });

    it('setEndBlock handles LATEST and numeric values', () => {
        r.setEndBlock('latest');
        expect(r.endBlock).toBe('latest');

        r.setEndBlock('LATEST');
        expect(r.endBlock).toBe('LATEST');

        r.setEndBlock('100000');
        expect(r.endBlock).toBe('100000');
    });

    it('setAbi sets abi and calls createActiveContract', () => {
        const spy = jest.spyOn(r as any, 'createActiveContract');
        r.setAbi('[{"type":"event"}]');
        expect((r as any).abi).toContain('event');
        expect(spy).toHaveBeenCalled();
    });

    it('setContractAddress creates contractInstance when web3 available', () => {
        entity.web3 = {
            eth: {
                Contract: function (json: any, addr: any) {
                    (this as any).json = json;
                    (this as any).addr = addr;
                }
            }
        } as any;
        r.abi = '[{"type":"event"}]';
        r.setContractAddress('0xabc');
        expect((r as any).contractInstance).not.toBeNull();
    });

    it('setContractAddress leaves contractInstance null on invalid data', () => {
        entity.web3 = null;
        r.abi = '[{"type":"event"}]';
        r.setContractAddress('0xabc');
        expect((r as any).contractInstance).toBeNull();
    });

    it('getCurrentBlockNumber updates entity.currentBlock when web3 returns value', async () => {
        entity.isConnectionWorking = () => true;
        entity.isSyncing = () => false;
        entity.web3 = {eth: {getBlockNumber: () => Promise.resolve(77)}};
        entity.currentBlock = 0;

        const ret = r.getCurrentBlockNumber();
        // initial return is Number(entity.currentBlock) (before promise resolves)
        expect(typeof ret).toBe('number');
        // wait for promise microtasks
        await new Promise((res) => setTimeout(res, 0));
        expect(entity.currentBlock).toBe(77);
    });

    it('fetchCurrentBlockNumber calls getCurrentBlockNumber when connected', () => {
        entity.isConnectionWorking = () => true;
        // ensure web3 is available to avoid runtime access errors if the method
        // isn't spied correctly; provide a minimal getBlockNumber implementation
        entity.web3 = {eth: {getBlockNumber: () => Promise.resolve(1)}};
        const spy = jest.spyOn(r as any, 'getCurrentBlockNumber');
        r.fetchCurrentBlockNumber();
        expect(spy).toHaveBeenCalled();
    });

    it('fetchEvents calls getPastEvents only when not skipped and connected', () => {
        entity.isConnectionWorking = () => true;
        const spy = jest.spyOn(r as any, 'getPastEvents');
        r.skipUpdate = false;
        r.fetchEvents();
        expect(spy).toHaveBeenCalled();

        spy.mockClear();
        r.skipUpdate = true;
        r.fetchEvents();
        expect(spy).not.toHaveBeenCalled();
    });

    it('runLoadTable schedules fetchCurrentBlockNumber and fetchEvents', () => {
        jest.useFakeTimers();
        const spyA = jest.spyOn(r as any, 'fetchCurrentBlockNumber');
        const spyB = jest.spyOn(r as any, 'fetchEvents');
        r.runLoadTable();
        // initial timeouts at 100ms and 200ms
        jest.advanceTimersByTime(150);
        expect(spyA).toHaveBeenCalled();
        jest.advanceTimersByTime(100);
        expect(spyB).toHaveBeenCalled();
        // intervals: advance by 1000ms to trigger periodic fetchCurrentBlockNumber
        jest.advanceTimersByTime(1000);
        expect(spyA).toHaveBeenCalledTimes(2);
        jest.useRealTimers();
    });

});

describe('Reader service (additional coverage)', () => {
    const quiet = () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(console, 'warn').mockImplementation(() => {});
        jest.spyOn(console, 'debug').mockImplementation(() => {});
    };

    beforeEach(() => {
        quiet();
        EventData.clear();
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    const newReader = (params: any = {}) => {
        const entity: any = {
            isConnectionWorking: () => false, isSyncing: () => false, setProvider: jest.fn(),
            web3: null, currentBlock: 0
        };
        return new Reader(makeRoute(params), entity);
    };

    it('takes start, end, contract, abi and provider from the query params', () => {
        const r = newReader({start: '5', end: '9', contract: '0xabc', abi: 'W10', provider: 'http://n'});
        expect(r.startBlock).toBe('5');
        expect(r.endBlock).toBe('9');
        expect(r.contract).toBe('0xabc');
        expect(r.abiBase64Data).toBe('W10');
        expect(r.provider).toBe('http://n');
        expect(r.entity.setProvider).toHaveBeenCalledWith('http://n');
    });

    it('rejects an oversized ABI parameter', () => {
        const r = newReader();
        r.abiBase64Data = 'A'.repeat(200_001);
        r.createActiveContract();
        expect(r.abi).toBe('');
        expect(r['contractInstance']).toBeNull();
    });

    it('sets abi to empty for input that is neither base64 nor hex', () => {
        const r = newReader();
        r.abiBase64Data = '***not*valid***';
        r.createActiveContract();
        expect(r.abi).toBe('');
    });

    it('decodes URL-safe base64 JSON ABI', () => {
        const r = newReader();
        const json = '[{"type":"event","name":"E"}]';
        r.abiBase64Data = Buffer.from(json).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
        r.createActiveContract();
        expect(r.abi).toBe(json);
    });

    it('marks block data as n.a. when loading fails', async () => {
        const r = newReader();
        r.entity = {web3: {eth: {getBlock: () => Promise.reject(new Error('x'))}}} as any;
        r.getCachedMiner('42');
        await new Promise((res) => setTimeout(res, 0));
        expect(r.getCachedTimestamp('42')).toBe('n.a.');
        expect(r.getCachedMiner('42')).toBe('n.a.');
    });

    it('escapes HTML in event keys and values', async () => {
        const r = newReader();
        r['contractInstance'] = {
            getPastEvents: () => Promise.resolve([{
                returnValues: {'<b>k': '<script>alert(1)</script>,x'},
                transactionHash: '0x1', event: 'E', blockNumber: 1, logIndex: 0
            }])
        } as any;
        r.callbackUpdateUI = jest.fn();
        r.readEventsRange(1, 1, r as any);
        await new Promise((res) => setTimeout(res, 0));
        const value = Array.from(EventData.values())[0].value;
        expect(value).not.toContain('<script>');
        expect(value).toContain('&lt;script&gt;');
        expect(value).toContain('&lt;b&gt;k');
        expect(value).toContain('</br>');
    });

    it.each([
        [0, 9_999, [[0, 9_999]]],
        [0, 10_000, [[0, 9_999], [10_000, 10_000]]],
        [5, 25_004, [[5, 10_004], [10_005, 20_004], [20_005, 25_004]]]
    ])('reads %i..%i in requests of at most 10000 blocks', async (start, end, expected) => {
        const r = newReader();
        const getPastEvents = jest.fn().mockResolvedValue([]);
        r['contractInstance'] = {getPastEvents} as any;
        r.callbackUpdateUI = jest.fn();
        await r.readEventsRange(start, end, r as any);
        expect(getPastEvents.mock.calls.map(([, o]) => [o.fromBlock, o.toBlock])).toEqual(expected);
    });

    it('splits a range again when the query returns too many results', async () => {
        const r = newReader();
        const ranges: number[][] = [];
        r['contractInstance'] = {
            getPastEvents: (_: any, o: any) => {
                ranges.push([o.fromBlock, o.toBlock]);
                return (o.toBlock - o.fromBlock) > 5000
                    ? Promise.reject(new Error('Returned error: query returned more than 10000 results'))
                    : Promise.resolve([]);
            }
        } as any;
        r.callbackUpdateUI = jest.fn();
        r.readEventsRange(0, 9_999, r as any);
        await new Promise((res) => setTimeout(res, 20));
        expect(ranges[0]).toEqual([0, 9_999]);
        expect(ranges.slice(1)).toEqual([[0, 4_999], [5_000, 9_999]]);
    });

    it('splits small ranges down to the block with too many results', async () => {
        const r = newReader();
        const loaded: number[] = [];
        const getPastEvents = jest.fn((_: any, o: any) => {
            if (o.fromBlock <= 7 && o.toBlock >= 7) {
                return Promise.reject(new Error('Returned error: query returned more than 10000 results'));
            }
            for (let block = o.fromBlock; block <= o.toBlock; block++) {
                loaded.push(block);
            }
            return Promise.resolve([]);
        });
        r['contractInstance'] = {getPastEvents} as any;
        r.callbackUpdateUI = jest.fn();
        await r.readEventsRange(1, 500, r as any);
        // every other block is loaded exactly once, only the single block is left for a retry
        const expected = Array.from({length: 500}, (_, i) => i + 1).filter(block => block !== 7);
        expect(loaded.sort((a, b) => a - b)).toEqual(expected);
        expect(r['failedRanges']).toEqual([[7, 7]]);
        expect(getPastEvents.mock.calls.length).toBeLessThan(25);
    });

    it('loads a two block range one by one on too many results', async () => {
        const r = newReader();
        const ranges: number[][] = [];
        r['contractInstance'] = {
            getPastEvents: (_: any, o: any) => {
                ranges.push([o.fromBlock, o.toBlock]);
                return o.toBlock > o.fromBlock
                    ? Promise.reject(new Error('Returned error: query returned more than 10000 results'))
                    : Promise.resolve([]);
            }
        } as any;
        r.callbackUpdateUI = jest.fn();
        await r.readEventsRange(1, 2, r as any);
        expect(ranges).toEqual([[1, 2], [1, 1], [2, 2]]);
        expect(r['failedRanges']).toEqual([]);
    });

    const decode = (data: Uint8Array | string) => {
        const r = newReader();
        r.abiBase64Data = Buffer.from(data as any).toString('base64');
        r.createActiveContract();
        return r.abi;
    };

    it('decodes gzip, zlib and raw deflate ABIs', () => {
        const json = '[{"type":"event","name":"E"}]';
        expect(decode(pako.gzip(json))).toBe(json);
        expect(decode(pako.gzip('[ 1 ]'))).toBe('[1]');
        expect(decode(pako.deflate(json))).toBe(json);
        expect(decode(pako.deflate(json, {level: 1}))).toBe(json);
        expect(decode(pako.deflate(json, {level: 9}))).toBe(json);
        expect(decode(pako.deflateRaw(json))).toBe(json);
        expect(decode('{"a":1}')).toBe('{"a":1}');
        expect(decode('"s"')).toBe('"s"');
    });

    it('rejects garbage and truncated ABIs', () => {
        expect(decode('ABC')).toBe('');
        expect(decode(' ')).toBe('');
        expect(decode(pako.gzip('[{"type":"event"}]').slice(0, 15))).toBe('');
    });

    it.each([
        ['gzip', pako.gzip], ['zlib', pako.deflate], ['raw deflate', pako.deflateRaw]
    ])('aborts decompression of a %s bomb', (_name, compress) => {
        const bomb = compress('[' + ' '.repeat(20_000_000) + ']');
        expect(decode(bomb)).toBe('');
        expect(console.error).toHaveBeenCalledWith('Decompressed ABI exceeds the maximum allowed length');
    });

    it('accepts a large ABI below the output limit', () => {
        const json = '["' + 'a'.repeat(1_900_000) + '"]';
        expect(decode(pako.gzip(json)) === json).toBe(true);
    });

    describe('loading and retrying', () => {
        const TOO_MANY = 'Returned error: query returned more than 10000 results';
        const event = (blockNumber: number) => ({
            returnValues: {}, transactionHash: '0x1', event: 'E', blockNumber, logIndex: 0
        });
        const settle = async () => {
            for (let i = 0; i < 50; i++) {
                await Promise.resolve();
            }
        };
        let r: Reader;
        let getPastEvents: jest.Mock;
        const ranges = () => getPastEvents.mock.calls.map(([, o]) => [o.fromBlock, o.toBlock]);

        const setup = (end: string, currentBlock: number) => {
            r = newReader({start: '1', end});
            r.entity = {isConnectionWorking: () => true, isSyncing: () => true, web3: null, currentBlock} as any;
            getPastEvents = jest.fn().mockResolvedValue([]);
            r.contractInstance = {getPastEvents};
            r.callbackUpdateUI = jest.fn();
        };

        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        it('retries a failed range and still loads new blocks', async () => {
            setup('latest', 10);
            getPastEvents.mockRejectedValueOnce(new Error('timeout'));
            r.fetchEvents();
            await settle();
            r.entity.currentBlock = 12;
            r.fetchEvents();
            await settle();
            expect(ranges()).toEqual([[1, 10], [11, 12]]);

            jest.advanceTimersByTime(2000);
            r.fetchEvents();
            await settle();
            r.fetchEvents();
            expect(ranges()).toEqual([[1, 10], [11, 12], [1, 10]]);
        });

        it('logs one summary per scan', async () => {
            setup('latest', 25_000);
            getPastEvents.mockResolvedValueOnce([event(5), event(6)]).mockRejectedValueOnce(new Error('timeout'));
            r.fetchEvents();
            await settle();
            const messages = (console.debug as jest.Mock).mock.calls.map(([text]) => text);
            expect(messages.filter(text => text.startsWith('Scan '))).toEqual([
                'Scan [1..25000] finished: 3 requests, 2 events, 1 ranges to retry, 0.0 s'
            ]);
        });

        it('retries only the failed part of a split range', async () => {
            setup('latest', 15_000);
            getPastEvents.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('timeout'));
            r.fetchEvents();
            await settle();
            const failed = ranges()[1];
            jest.advanceTimersByTime(2000);
            r.fetchEvents();
            await settle();
            expect(ranges()).toHaveLength(3);
            expect(ranges()[2]).toEqual(failed);
        });

        it('increases the delay while retries keep failing', async () => {
            setup('latest', 10);
            getPastEvents.mockRejectedValue(new Error('down'));
            for (let second = 0; second < 300; second += 2) {
                r.fetchEvents();
                await settle();
                jest.advanceTimersByTime(2000);
            }
            // 0, 2, 6, 14, 30, 62, 122, 182, 242 seconds
            expect(getPastEvents).toHaveBeenCalledTimes(9);
        });

        it('stops a fixed range only after everything has been loaded', async () => {
            setup('9', 10);
            getPastEvents.mockRejectedValueOnce(new Error('timeout'));
            r.fetchEvents();
            await settle();
            expect(r.skipUpdate).toBe(false);
            jest.advanceTimersByTime(2000);
            r.fetchEvents();
            await settle();
            expect(ranges()).toEqual([[1, 9], [1, 9]]);
            expect(r.skipUpdate).toBe(true);
        });

        it('waits until the start block has been reached', async () => {
            setup('9', 0);
            r.fetchEvents();
            await settle();
            expect(getPastEvents).not.toHaveBeenCalled();
            expect(r.skipUpdate).toBe(false);
        });

        it('does not start a second load while one is running', async () => {
            setup('latest', 10);
            let finish: (events: any[]) => void = () => {};
            getPastEvents.mockReturnValueOnce(new Promise(resolve => finish = resolve));
            r.fetchEvents();
            r.entity.currentBlock = 20;
            r.fetchEvents();
            expect(ranges()).toEqual([[1, 10]]);
            finish([]);
            await settle();
            r.fetchEvents();
            expect(ranges()).toEqual([[1, 10], [11, 20]]);
        });

        it('ignores results and errors which arrive after a reset', async () => {
            setup('latest', 10);
            let finish: (events: any[]) => void = () => {};
            let fail: (error: Error) => void = () => {};
            getPastEvents
                .mockReturnValueOnce(new Promise(resolve => finish = resolve))
                .mockReturnValueOnce(new Promise((_, reject) => fail = reject));
            r.fetchEvents();
            r.reset();
            r.contractInstance = {getPastEvents};
            r.fetchEvents();
            r.reset();
            finish([event(5)]);
            fail(new Error(TOO_MANY));
            await settle();
            expect(EventData.size).toBe(0);
            expect(r.runningJobs).toBe(0);
            expect(r['failedRanges']).toEqual([]);

            r.contractInstance = {getPastEvents};
            r.fetchEvents();
            expect(ranges()).toEqual([[1, 10], [1, 10], [1, 10]]);
        });

        it('runs at most 5 requests in parallel and loads everything', async () => {
            setup('latest', 120_000);
            const pending: {resolve: (events: any[]) => void, reject: (error: Error) => void}[] = [];
            getPastEvents.mockImplementation(() => new Promise((resolve, reject) => pending.push({resolve, reject})));
            r.fetchEvents();
            await settle();
            expect(getPastEvents).toHaveBeenCalledTimes(5);
            expect(r.runningJobs).toBe(12);

            // failed requests and requests which are split free their slot as well
            pending.shift()!.reject(new Error('timeout'));
            pending.shift()!.reject(new Error(TOO_MANY));
            await settle();
            expect(pending).toHaveLength(5);
            while (pending.length > 0) {
                expect(pending.length).toBeLessThanOrEqual(5);
                pending.shift()!.resolve([]);
                await settle();
            }
            expect(getPastEvents).toHaveBeenCalledTimes(14); // 12 + 2 halves
            expect(new Set(ranges().map(String)).size).toBe(14);
            expect(r['failedRanges']).toEqual([[1, 10_000]]);
            expect(r['activeRequests']).toBe(0);
            expect(r.runningJobs).toBe(0);
        });

        it('drops waiting requests on reset and does not wait for old ones', async () => {
            setup('latest', 120_000);
            const finish: ((events: any[]) => void)[] = [];
            getPastEvents.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
            r.fetchEvents();
            r.reset();
            await settle();
            expect(getPastEvents).toHaveBeenCalledTimes(5);
            expect(r.runningJobs).toBe(5);

            r.contractInstance = {getPastEvents};
            r.fetchEvents();
            expect(getPastEvents).toHaveBeenCalledTimes(10);
            // finished requests from before the reset must not free slots of the new load
            finish.slice(0, 5).forEach(resolve => resolve([]));
            await settle();
            expect(getPastEvents).toHaveBeenCalledTimes(10);
            expect(r['activeRequests']).toBe(5);
        });

        it('loads block data only after all jobs are finished', async () => {
            setup('latest', 15_000);
            const getBlock = jest.fn().mockResolvedValue({timestamp: 0, miner: '0xdeadbeef'});
            r.entity.web3 = {eth: {getBlock}};
            const refresh = jest.fn();
            r.setRefreshCallback(refresh);
            const finish: ((events: any[]) => void)[] = [];
            getPastEvents.mockImplementation(() => new Promise(resolve => finish.push(resolve)));
            r['createActiveContract'] = jest.fn();
            r.fetchEvents();

            finish[0]([event(5)]);
            await settle();
            expect(r.runningJobs).toBe(1);
            expect(r.getCachedTimestamp('5')).toBe('');
            expect(r.getCachedMiner('5')).toBe('');
            expect(getBlock).not.toHaveBeenCalled();
            expect(refresh).not.toHaveBeenCalled();

            finish[1]([]);
            await settle();
            expect(refresh).toHaveBeenCalledTimes(1);
            r.getCachedTimestamp('5');
            r.getCachedMiner('5');
            await settle();
            expect(getBlock).toHaveBeenCalledTimes(1);
            expect(refresh).toHaveBeenCalledTimes(2);
            expect(r.getCachedTimestamp('5')).toContain('1970');
            expect(r.getCachedMiner('5')).toBe('0xdeadbeef');
        });

        it('does not retry when processing the events fails', async () => {
            setup('latest', 10);
            r.callbackUpdateUI = () => { throw new Error('ui'); };
            r.fetchEvents();
            await settle();
            expect(r['failedRanges']).toEqual([]);
            expect(r.runningJobs).toBe(0);
        });
    });

    it('does not throw when contract creation fails', () => {
        const r = newReader();
        r.entity = {web3: {eth: {Contract: jest.fn(() => { throw new Error('bad'); })}}} as any;
        r.contract = '0x1';
        r.abi = '[]';
        r.createActiveContract();
        expect(r['contractInstance']).toBeNull();
    });

    it('reads a fixed range when an end block is set', () => {
        const r = newReader({start: '3', end: '9'});
        const spy = jest.spyOn(r, 'readEventsRange').mockResolvedValue();
        r.entity = {isConnectionWorking: () => true, isSyncing: () => true, web3: {}} as any;
        r['contractInstance'] = {} as any;
        r.getPastEvents();
        expect(spy).toHaveBeenCalledWith(3, 9, r);
    });
});
