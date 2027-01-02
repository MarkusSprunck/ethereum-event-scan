import {Web3} from 'web3';
import {EventContract} from './event-contract';

const ADDRESS = '0x9834FF49d61ac04Cd8Bf2E21a12F8aacc007A8E4';

const ABI = [
    {
        type: 'event', name: 'Transfer', inputs: [
            {name: 'from', type: 'address', indexed: true},
            {name: 'to', type: 'address', indexed: true},
            {name: 'value', type: 'uint256', indexed: false}]
    },
    {
        type: 'event', name: 'Message', inputs: [
            {name: '_id', type: 'bytes32', indexed: true},
            {name: 'text', type: 'string', indexed: false},
            {name: 'flags', type: 'bool[]', indexed: false}]
    },
    {type: 'event', name: 'Empty', inputs: []},
    {type: 'function', name: 'foo', inputs: [], outputs: [], stateMutability: 'view'}
];

describe('EventContract', () => {
    const web3 = new Web3();
    const signature = (text: string) => web3.utils.keccak256(text);
    const word = (digit: string) => '0x' + digit.repeat(64);
    const account = '0x' + '0'.repeat(24) + 'ab'.repeat(20);
    const number = web3.eth.abi.encodeParameter('uint256', '123456789012345678901234567890');

    const log = (topics: string[], data = '0x', overrides = {}) => ({
        address: ADDRESS, topics, data, blockNumber: '0x10', transactionHash: word('a'), logIndex: '0x1f',
        blockHash: word('b'), transactionIndex: '0x0', removed: false, ...overrides
    });

    const transfer = signature('Transfer(address,address,uint256)');

    function create(response: any) {
        const request = jest.fn().mockImplementation(async (payload: any) =>
            ({jsonrpc: '2.0', id: payload.id, ...response}));
        const contract = new (new Web3({request} as any)).eth.Contract(ABI as any, ADDRESS);
        return {request, contract, events: new EventContract(contract)};
    }

    const range = {fromBlock: 0, toBlock: 255};

    it('requests the logs of the contract with hex block numbers', async () => {
        const {request, events} = create({result: []});
        expect(await events.getPastEvents('allEvents', range)).toEqual([]);
        expect(request).toHaveBeenCalledTimes(1);
        expect(request.mock.calls[0][0]).toMatchObject({
            method: 'eth_getLogs', params: [{address: ADDRESS, fromBlock: '0x0', toBlock: '0xff'}]
        });
    });

    it('returns the same events as web3', async () => {
        const {contract, events} = create({
            result: [
                log([transfer, account, account], number),
                log([signature('Message(bytes32,string,bool[])'), word('c')],
                    web3.eth.abi.encodeParameters(['string', 'bool[]'], ['<b>ä,b</b>', [true, false]])),
                log([signature('Empty()')]),
                log([transfer, account], number), // other indexed parameters
                log([word('d'), account], number), // not in the abi
                log([], number) // anonymous
            ]
        });
        const pick = (list: any[]) => list.map(e => ({
            event: e.event, block: '' + e.blockNumber, hash: e.transactionHash, index: '' + e.logIndex,
            values: Object.entries(e.returnValues).filter(([key]) => key !== '__length__')
        }));

        const actual = pick(await events.getPastEvents('allEvents', range));

        expect(actual).toEqual(pick(await contract.getPastEvents('allEvents' as any, range) as any[]));
        expect(actual.map(e => e.event)).toEqual(['Transfer', 'Message', 'Empty', 'Transfer', undefined, undefined]);
    });

    it('keeps the web3 error message used to split ranges', async () => {
        const {events} = create({error: {code: -32005, message: 'query returned more than 10000 results'}});
        await expect(events.getPastEvents('allEvents', range))
            .rejects.toThrow('Returned error: query returned more than 10000 results');
    });

    it.each([
        ['transactionHash', '<img src=x>'],
        ['logIndex', 'x'],
        ['blockNumber', '<b>'],
        ['data', '0xzz'],
        ['topics', ['<b>']],
        ['topics', null]
    ])('rejects logs with an invalid %s', async (key, value) => {
        const {events} = create({result: [log([transfer, account, account], number, {[key as string]: value})]});
        await expect(events.getPastEvents('allEvents', range)).rejects.toThrow('Invalid log');
    });

    it('marks pending logs with an undefined block number', async () => {
        const {events} = create({result: [log([signature('Empty()')], '0x', {blockNumber: null})]});
        expect((await events.getPastEvents('allEvents', range))[0].blockNumber).toBeUndefined();
    });
});
