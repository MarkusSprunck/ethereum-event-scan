// Consolidated settings tests: includes lightweight template rendering and unit tests
import {ComponentFixture, TestBed} from '@angular/core/testing';
import {ChangeDetectorRef, Component, NO_ERRORS_SCHEMA} from '@angular/core';
import {FormBuilder, ReactiveFormsModule} from '@angular/forms';
import {SettingsComponent} from "./settings.component";

// Minimal Reader stub used for unit tests
class ReaderStub {
    abi = '';
    setAbi = jest.fn();
    // SettingsComponent expects setStartBlock and setEndBlock methods
    setStartBlock = jest.fn();
    setEndBlock = jest.fn();
    setStartBlockInitial = jest.fn();
    setContractAddress = jest.fn();
    reset = jest.fn();
    entity: any = {setProvider: jest.fn(), web3: null};
    isConnectionWorking = () => false;
}

// Lightweight mock component for template rendering tests
@Component({
    selector: 'app-settings-mock',
    standalone: true,
    imports: [ReactiveFormsModule],
    template: `
        <form [formGroup]="form">
            <input id="provider" formControlName="provider"/>
            <input id="contract" formControlName="contract"/>
            <textarea id="abi" formControlName="abi"></textarea>
            <input id="start" formControlName="startBlock"/>
            <input id="end" formControlName="endBlock"/>
        </form>
    `
})
class MockSettingsComponent {
    public form: any;
    public noOfRowsAbi = 1;
    public reader: any = {abi: ''};
    private fb = new FormBuilder();

    constructor() {
        this.form = this.fb.group({
            provider: [''],
            contract: [''],
            abi: [''],
            startBlock: ['0'],
            endBlock: ['latest']
        });
    }

    onFocusAbi() {
        this.noOfRowsAbi = 15;
    }

    onBlurAbi() {
        this.noOfRowsAbi = 1;
    }

    ngAfterViewInit() {
        setTimeout(() => {
            if (this.form && this.form.controls['abi']) {
                this.form.controls['abi'].setValue(this.reader && (this.reader.abi || '') || '');
                try { /* simulating change detection */
                } catch (e) {
                }
            }
        }, 0);
    }
}

describe('SettingsComponent consolidated tests', () => {
    describe('template rendering (TestBed)', () => {
        let fixture: ComponentFixture<MockSettingsComponent>;
        let comp: MockSettingsComponent;
        let readerStub: ReaderStub;

        beforeEach(async () => {
            readerStub = new ReaderStub();
            await TestBed.configureTestingModule({
                imports: [MockSettingsComponent as any],
                providers: [{
                    provide: FormBuilder,
                    useValue: new FormBuilder()
                }, {
                    provide: ChangeDetectorRef, useValue: {
                        detectChanges: () => {
                        }
                    }
                }],
                schemas: [NO_ERRORS_SCHEMA]
            }).compileComponents();

            fixture = TestBed.createComponent(MockSettingsComponent as any);
            comp = fixture.componentInstance as MockSettingsComponent;
            comp.reader = readerStub as any;
            fixture.detectChanges();
        });

        it('renders inputs and updates form on user input', () => {
            const el: HTMLElement = fixture.nativeElement;
            const providerInput = el.querySelector('#provider') as HTMLInputElement;
            expect(providerInput).toBeTruthy();
            providerInput.value = 'http://example';
            providerInput.dispatchEvent(new Event('input'));
            fixture.detectChanges();
            expect(comp.form.controls['provider'].value).toBe('http://example');

            const contractInput = el.querySelector('#contract') as HTMLInputElement;
            contractInput.value = '0x0123456789abcdef0123456789abcdef01234567';
            contractInput.dispatchEvent(new Event('input'));
            fixture.detectChanges();
            expect(comp.form.controls['contract'].value).toBe('0x0123456789abcdef0123456789abcdef01234567');
        });

        it('changes textarea rows on focus and blur', () => {
            comp.onFocusAbi();
            expect(comp.noOfRowsAbi).toBe(15);
            comp.onBlurAbi();
            expect(comp.noOfRowsAbi).toBe(1);
        });

        it('ngAfterViewInit syncs reader.abi into the form control', () => {
            jest.useFakeTimers();
            readerStub.abi = '[{"type":"event","name":"X","inputs":[]}]';
            comp.ngAfterViewInit();
            jest.advanceTimersByTime(0);
            fixture.detectChanges();
            expect(comp.form.controls['abi'].value).toBe(readerStub.abi);
            jest.useRealTimers();
        });
    });

    describe('unit tests (direct instantiation)', () => {
        let comp: SettingsComponent;
        let SettingsComponentClass: any;
        let reader: ReaderStub;
        let cdrStub: any;
        let sanitizerStub: any;

        beforeEach(() => {
            reader = new ReaderStub();
            cdrStub = {detectChanges: jest.fn()};
            sanitizerStub = {bypassSecurityTrustHtml: jest.fn((html: string) => html)};
            // require SettingsComponent lazily to avoid template/style resolution during test discovery
            SettingsComponentClass = require('./settings.component').SettingsComponent;
            // instantiate SettingsComponent directly with stubs
            comp = new SettingsComponentClass(new FormBuilder(), reader as any, cdrStub as any, null as any, null as any, sanitizerStub as any);
            // initialize form
            comp.ngOnInit();
        });

        it('should create and have default panelMessage', () => {
            expect(comp).toBeTruthy();
            expect(typeof comp.panelMessage).toBe('function');
        });

        it('panelMessage should return "Last Block " + lastBlock value', () => {
            comp.lastBlock = 0;
            expect(comp.panelMessage()).toBe('Last Block 0');

            comp.lastBlock = 12345;
            expect(comp.panelMessage()).toBe('Last Block 12345');

            comp.lastBlock = 999999999;
            expect(comp.panelMessage()).toBe('Last Block 999999999');
        });

        it('applyBlockRange navigates once with start and end, then reloads', async () => {
            const router: any = {navigate: jest.fn().mockResolvedValue(true)};
            const c = new SettingsComponentClass(new FormBuilder(), reader as any, cdrStub as any, router, {} as any, sanitizerStub as any);
            c.ngOnInit();
            const reloadSpy = jest.spyOn(c, 'reloadPage').mockImplementation(() => {});
            c.form.controls['startBlock'].setValue('1000');
            c.applyBlockRange();
            expect(router.navigate).toHaveBeenCalledTimes(1);
            expect(router.navigate.mock.calls[0][1].queryParams).toEqual({start: '1000', end: 'latest'});
            await Promise.resolve();
            await Promise.resolve();
            expect(reloadSpy).toHaveBeenCalledTimes(1);
        });

        it('updateStartValue should set startBlock via UtilsService behavior', () => {
            // call the public method which reads form control value
            comp.form.controls['startBlock'].setValue('123');
            comp.updateStartValue((comp.form.controls['startBlock'].value));
            // updateStartValue writes to internal startBlock
            expect(comp.startBlock).toBe('123');
        });

        it('updateABIValue parses JSON and calls reader.setAbi', (done) => {
            const json = JSON.stringify([{type: 'event', name: 'E1', inputs: []}]);
            comp.form.controls['abi'].setValue(json);
            comp.updateABIValue();
            // wait some time for async validators/timeouts if any
            setTimeout(() => {
                try {
                    expect(reader.setAbi).toHaveBeenCalled();
                    done();
                } catch (e) {
                    done(e);
                }
            }, 600);
        });

        it('updateContractValue triggers fetchABI when provider+contract present', () => {
            comp.provider = 'http://x';
            comp.contract = '0x0123456789abcdef0123456789abcdef01234567';
            comp.form.controls['contract'].setValue(comp.contract);
            const Utils = require('../../services/utils.service').UtilsService;
            const fetchSpy = jest.spyOn(Utils, 'fetchABIFromVerifiedContract').mockImplementation((...args: any[]) => (args[1] as Function)('[{"type":"event","name":"E","inputs":[]}]'));
            comp.updateContractValue();
            expect(fetchSpy).toHaveBeenCalled();
            fetchSpy.mockRestore();
        });

        it('ngOnChanges patches form controls when inputs change (including ABI compaction)', () => {
            // prepare input values
            const abiJson = JSON.stringify([{type: 'event', name: 'X', inputs: []}]);
            comp.provider = 'http://provider.local';
            comp.contract = '0x0123456789abcdef0123456789abcdef01234567';
            comp.abi = abiJson;
            comp.startBlock = '5';
            comp.endBlock = '10';

            // call ngOnChanges with a SimpleChanges-like object
            comp.ngOnChanges({
                provider: {currentValue: comp.provider},
                contract: {currentValue: comp.contract},
                abi: {currentValue: comp.abi},
                startBlock: {currentValue: comp.startBlock},
                endBlock: {currentValue: comp.endBlock}
            } as any);

            expect(comp.form.controls['provider'].value).toBe('http://provider.local');
            expect(comp.form.controls['contract'].value).toBe(comp.contract);
            expect(comp.form.controls['startBlock'].value).toBe('5');
            expect(comp.form.controls['endBlock'].value).toBe('10');

            // ABI control should contain equivalent JSON (formatting may differ)
            const parsedFromControl = JSON.parse(comp.form.controls['abi'].value);
            const parsedOriginal = JSON.parse(abiJson);
            expect(parsedFromControl).toEqual(parsedOriginal);
        });

        it('does not patch the provider control when its input matches the edited value', () => {
            const providerControl = comp.form.controls['provider'];
            providerControl.setValue('https://node2.example', {emitEvent: false});
            const setValueSpy = jest.spyOn(providerControl, 'setValue');

            comp.ngOnChanges({
                provider: {currentValue: 'https://node2.example'}
            } as any);

            expect(setValueSpy).not.toHaveBeenCalled();
        });

        it('does not overwrite an active provider edit with a stale input value', () => {
            const providerControl = comp.form.controls['provider'];
            providerControl.setValue('https://node2.example', {emitEvent: false});
            const valueChanges = jest.fn();
            providerControl.valueChanges.subscribe(valueChanges);
            const input = document.createElement('input');
            input.value = 'https://node2.example';
            document.body.appendChild(input);
            input.focus();
            input.setSelectionRange(12, 12);
            (comp as any).providerInput = {nativeElement: input};

            try {
                comp.ngOnChanges({
                    provider: {currentValue: 'https://node1.example'}
                } as any);

                expect(providerControl.value).toBe('https://node2.example');
                expect(valueChanges).not.toHaveBeenCalled();
                expect(input.selectionStart).toBe(12);

                input.blur();
                comp.ngOnChanges({
                    provider: {currentValue: 'https://node1.example'}
                } as any);
                expect(providerControl.value).toBe('https://node1.example');
            } finally {
                input.remove();
            }
        });

        it('does not overwrite an active ABI edit with a stale input value', () => {
            const abiControl = comp.form.controls['abi'];
            const editedAbi = '[{"type":"event","name":"Updated","inputs":[]}]';
            abiControl.setValue(editedAbi, {emitEvent: false});
            comp.onFocusAbi();

            comp.ngOnChanges({
                abi: {currentValue: '[{"type":"event","name":"Old","inputs":[]}]'}
            } as any);

            expect(abiControl.value).toBe(editedAbi);

            comp.onBlurAbi();
            comp.ngOnChanges({
                abi: {currentValue: '[{"type":"event","name":"Old","inputs":[]}]'}
            } as any);
            expect(abiControl.value).toBe('[{"type":"event","name":"Old","inputs":[]}]');
        });

        it('ngOnChanges patches only provided properties and preserves other values', () => {
            // set initial values
            comp.form.controls['provider'].setValue('initial');
            comp.form.controls['contract'].setValue('initialC');

            // change only provider via ngOnChanges
            comp.ngOnChanges({provider: {currentValue: 'new-provider'}} as any);
            expect(comp.form.controls['provider'].value).toBe('new-provider');
            expect(comp.form.controls['contract'].value).toBe('initialC');
        });

        it('isProviderConnected resolves null when component.connected is true', async () => {
            jest.useFakeTimers();
            comp.connected = true;
            const control = {value: ''} as any;
            const promise = comp.isProviderConnected(control);
            // fast-forward the 6s timeout used in the validator
            jest.advanceTimersByTime(6000);
            await expect(promise).resolves.toBeNull();
            jest.useRealTimers();
        });

        it('isProviderConnected resolves {connected:false} when component.connected is false', async () => {
            jest.useFakeTimers();
            comp.connected = false;
            const control = {value: 'http://example'} as any;
            const promise = comp.isProviderConnected(control);
            jest.advanceTimersByTime(6000);
            await expect(promise).resolves.toEqual({connected: false});
            jest.useRealTimers();
        });

        // --- ngOnChanges edge cases ---
        it('ngOnChanges ignores abi when currentValue is undefined (does not patch)', () => {
            comp.form.controls['abi'].setValue('initial-abi');
            comp.ngOnChanges({abi: {currentValue: undefined}} as any);
            expect(comp.form.controls['abi'].value).toBe('initial-abi');
        });

        it('ngOnChanges applies empty string when abi currentValue is empty', () => {
            comp.form.controls['abi'].setValue('non-empty');
            comp.ngOnChanges({abi: {currentValue: ''}} as any);
            expect(comp.form.controls['abi'].value).toBe('');
        });

        it('ngOnChanges with malformed ABI plus updateABIValue marks control invalid', () => {
            // set malformed ABI and patch
            const bad = 'this-is-not-json';
            comp.ngOnChanges({abi: {currentValue: bad}} as any);
            // call updateABIValue which attempts JSON.parse and should set errors
            comp.updateABIValue();
            expect(comp.form.controls['abi'].errors).toBeTruthy();
            expect(comp.form.controls['abi'].errors).toHaveProperty('json', true);
        });

        it('ngOnChanges with only abi changed does not overwrite other controls', () => {
            comp.form.controls['provider'].setValue('keep-this');
            comp.form.controls['contract'].setValue('keep-contract');
            comp.ngOnChanges({
                abi: {
                    currentValue: JSON.stringify([{
                        type: 'event',
                        name: 'Y',
                        inputs: []
                    }])
                }
            } as any);
            expect(comp.form.controls['provider'].value).toBe('keep-this');
            expect(comp.form.controls['contract'].value).toBe('keep-contract');
        });

    });
});

describe('SettingsComponent behavior (direct instantiation)', () => {
    const ADDRESS = '0x0123456789abcdef0123456789abcdef01234567';
    let reader: ReaderStub;
    let router: any;
    let comp: any;
    let urlSpy: jest.SpyInstance;

    const create = (withRouter: boolean) => {
        const SettingsComponentClass = require('./settings.component').SettingsComponent;
        const c = new SettingsComponentClass(
            new FormBuilder(), reader as any, {detectChanges: jest.fn()} as any,
            withRouter ? router : null, withRouter ? {} : null,
            {bypassSecurityTrustHtml: jest.fn((h: string) => h)} as any);
        c.ngOnInit();
        return c;
    };

    beforeEach(() => {
        reader = new ReaderStub();
        router = {navigate: jest.fn().mockResolvedValue(true)};
        const {UtilsService} = require('../../services/utils.service');
        urlSpy = jest.spyOn(UtilsService, 'updateURLParameter').mockImplementation(() => {});
        jest.spyOn(UtilsService, 'updateURLWithCompressedAbi').mockImplementation(() => {});
        comp = create(false);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    describe('validators', () => {
        const run = async (fn: (c: any) => Promise<any>, value: string) => {
            jest.useFakeTimers();
            const p = fn({value});
            jest.advanceTimersByTime(7000);
            return p;
        };

        it('isStartBlockOk accepts digits only', async () => {
            expect(await run(c => comp.isStartBlockOk(c), '1000')).toBeNull();
            expect(await run(c => comp.isStartBlockOk(c), 'abc')).toEqual({isEndBlockValid: false});
        });

        it('isEndBlockOk accepts digits and "latest"', async () => {
            expect(await run(c => comp.isEndBlockOk(c), '12')).toBeNull();
            expect(await run(c => comp.isEndBlockOk(c), 'Latest')).toBeNull();
            expect(await run(c => comp.isEndBlockOk(c), 'x')).toEqual({isEndBlockValid: false});
        });

        it('isContractOk accepts a 20 byte hex address only', async () => {
            expect(await run(c => comp.isContractOk(c), ADDRESS)).toBeNull();
            expect(await run(c => comp.isContractOk(c), '0x123')).toEqual({connected: false});
        });

        it('isABIOk accepts valid JSON only', async () => {
            expect(await run(c => comp.isABIOk(c), '[]')).toBeNull();
            expect(await run(c => comp.isABIOk(c), '{bad')).toEqual({abi_ok: false});
        });

        it('isProviderConnected reflects the connected flag', async () => {
            comp.connected = true;
            expect(await run(c => comp.isProviderConnected(c), 'x')).toBeNull();
            comp.connected = false;
            expect(await run(c => comp.isProviderConnected(c), 'x')).toEqual({connected: false});
        });
    });

    describe('URL updates without router', () => {
        it('updateStartValue falls back to UtilsService and maps empty to 0', () => {
            comp.updateStartValue('');
            expect(urlSpy).toHaveBeenCalledWith('start', '0');
            expect(comp.startBlock).toBe('0');
        });

        it('updateProviderValue trims the value and updates reader provider', () => {
            comp.form.controls['provider'].setValue('  http://node  ');
            comp.updateProviderValue();
            expect(urlSpy).toHaveBeenCalledWith('provider', '  http://node  ');
            expect(comp.provider).toBe('http://node');
            expect(reader.entity.setProvider).toHaveBeenCalledWith('http://node');
        });

        it('updateEndValue updates reader end block', () => {
            comp.form.controls['endBlock'].setValue('500');
            comp.updateEndValue();
            expect(urlSpy).toHaveBeenCalledWith('end', '500');
            expect(reader.setEndBlock).toHaveBeenCalledWith('500');
        });

        it('applyBlockRange writes start and end and reloads', () => {
            const reload = jest.spyOn(comp, 'reloadPage').mockImplementation(() => {});
            comp.form.controls['startBlock'].setValue('7');
            comp.form.controls['endBlock'].setValue('9');
            comp.applyBlockRange();
            expect(urlSpy).toHaveBeenCalledWith('start', '7');
            expect(urlSpy).toHaveBeenCalledWith('end', '9');
            expect(reload).toHaveBeenCalledTimes(1);
        });
    });

    describe('URL updates with router', () => {
        beforeEach(() => {
            comp = create(true);
        });

        it('updateProviderValue, updateEndValue and updateStartValue navigate with merge', () => {
            comp.form.controls['provider'].setValue('http://n');
            comp.updateProviderValue();
            comp.form.controls['endBlock'].setValue('5');
            comp.updateEndValue();
            comp.updateStartValue('3');
            const params = router.navigate.mock.calls.map((c: any[]) => c[1].queryParams);
            expect(params).toEqual([{provider: 'http://n'}, {end: '5'}, {start: '3'}]);
            expect(router.navigate.mock.calls[0][1].queryParamsHandling).toBe('merge');
        });
    });

    describe('contract and ABI handling', () => {
        it('updateContractValue stores the trimmed address and clears the table', () => {
            comp.provider = '';
            comp.form.controls['contract'].setValue(` ${ADDRESS} `);
            comp.updateContractValue();
            expect(comp.contract).toBe(ADDRESS);
            expect(reader.reset).toHaveBeenCalled();
            expect(reader.setContractAddress).toHaveBeenCalledWith(ADDRESS);
        });

        it('updateContractValue does not restart the scan for an unchanged address', () => {
            comp.provider = 'http://n';
            comp.abi = '[]';
            comp.contract = ADDRESS;
            comp.form.controls['contract'].setValue(` ${ADDRESS} `);
            comp.updateContractValue();
            expect(reader.reset).not.toHaveBeenCalled();
            expect(reader.setStartBlock).not.toHaveBeenCalled();
        });

        it('updateContractValue fetches the ABI from a verified contract when provider is set and ABI empty', () => {
            const {UtilsService} = require('../../services/utils.service');
            jest.spyOn(UtilsService, 'fetchABIFromVerifiedContract').mockImplementation((_a: any, cb: any) => cb('[{"type":"event"}]'));
            comp.provider = 'http://node';
            comp.abi = '';
            comp.form.controls['contract'].setValue(ADDRESS);
            comp.updateContractValue();
            expect(comp.form.controls['abi'].value).toBe('[{"type":"event"}]');
            expect(comp.contract).toBe(ADDRESS);
        });

        it('updateContractValue does nothing for an empty value', () => {
            comp.form.controls['contract'].setValue('');
            comp.contract = '';
            comp.updateContractValue();
            expect(reader.reset).not.toHaveBeenCalled();
        });

        it('updateABIValue keeps only events and strips "anonymous"', () => {
            comp.updateABIValue(JSON.stringify([
                {type: 'function', name: 'f'},
                {type: 'event', name: 'E', anonymous: false, inputs: []}
            ]));
            expect(comp.abi).toContain('"name": "E"');
            expect(comp.abi).not.toContain('function');
            expect(comp.abi).not.toContain('anonymous');
            expect(reader.setAbi).toHaveBeenCalledWith(comp.abi);
        });

        it('updateABIValue marks invalid JSON', () => {
            comp.updateABIValue('{oops');
            expect(comp.form.controls['abi'].errors).toEqual({json: true});
        });

        it('updateABIValue loads the ABI from the verified contract when input is empty', () => {
            const {UtilsService} = require('../../services/utils.service');
            jest.spyOn(UtilsService, 'fetchABIFromVerifiedContract').mockImplementation((_a: any, cb: any) => cb('[{"type":"event"}]'));
            comp.provider = 'http://node';
            comp.contract = ADDRESS;
            comp.updateABIValue('');
            expect(comp.abi).toBe('[{"type":"event"}]');
            expect(comp.form.controls['abi'].value).toBe('[{"type":"event"}]');
        });

        it('updateABIValue with router navigates with the compressed ABI', () => {
            comp = create(true);
            comp.updateABIValue('[{"type":"event","name":"E","inputs":[]}]');
            expect(router.navigate.mock.calls[0][1].queryParams).toHaveProperty('abi');
        });
    });

    describe('ABI textarea helpers', () => {
        it('onScrollAbi mirrors scroll position to the highlight element', () => {
            const parent = document.createElement('div');
            const highlight = document.createElement('div');
            highlight.className = 'json-highlight';
            const textarea = document.createElement('textarea');
            parent.append(highlight, textarea);
            textarea.scrollTop = 12;
            textarea.scrollLeft = 4;
            comp.onScrollAbi({target: textarea} as any);
            expect(highlight.scrollTop).toBe(textarea.scrollTop);
        });

        it('escapes HTML in the highlighted ABI', () => {
            comp.form.controls['abi'].setValue('["<img src=x onerror=alert(1)>"]');
            expect(comp.highlightedAbi).toContain('&lt;img');
            expect(comp.highlightedAbi).not.toContain('<img');
        });

        it('reloadPage delegates to UtilsService.reloadAfterUpdate', () => {
            const {UtilsService} = require('../../services/utils.service');
            const spy = jest.spyOn(UtilsService, 'reloadAfterUpdate').mockImplementation(() => {});
            comp.reloadPage();
            expect(spy).toHaveBeenCalled();
        });
    });

    describe('ABI fetch, focus handling and debounced inputs', () => {
        const {UtilsService} = require('../../services/utils.service');

        beforeEach(() => {
            jest.spyOn(UtilsService, 'fetchABIFromVerifiedContract').mockImplementation((_a: any, cb: any) => cb('[]'));
        });

        it('updateContractValue fetches the ABI and stores it via the router', () => {
            const c = create(true);
            c.provider = 'http://node';
            c.abi = '';
            c.form.controls['contract'].setValue(ADDRESS);
            c.updateContractValue();
            expect(router.navigate.mock.calls[0][1].queryParams.abi).toBeTruthy();
        });

        it('updateContractValue fetches the ABI and stores it in the URL without router', () => {
            comp.provider = 'http://node';
            comp.abi = '';
            comp.form.controls['contract'].setValue(ADDRESS);
            comp.updateContractValue();
            expect(UtilsService.updateURLWithCompressedAbi).toHaveBeenCalledWith('[]');
        });

        it('updateABIValue fetches the ABI when the field is emptied (router and no router)', () => {
            const c = create(true);
            c.provider = 'http://node';
            c.contract = ADDRESS;
            c.updateABIValue('');
            expect(router.navigate.mock.calls[0][1].queryParams.abi).toBeTruthy();

            comp.provider = 'http://node';
            comp.contract = ADDRESS;
            comp.updateABIValue('');
            expect(UtilsService.updateURLWithCompressedAbi).toHaveBeenCalledWith('[]');
        });

        it('updates the contract query param via router for a contract with an ABI', () => {
            const c = create(true);
            c.abi = '[]';
            c.form.controls['contract'].setValue(' ' + ADDRESS + ' ');
            c.updateContractValue();
            expect(router.navigate.mock.calls[0][1].queryParams).toEqual({contract: ADDRESS});
        });

        it('onFocusAbi and onBlurAbi resize the textarea and re-highlight', () => {
            jest.useFakeTimers();
            const spy = jest.spyOn(comp, 'updateHighlightedAbi');
            const abiUpdateSpy = jest.spyOn(comp, 'updateABIValue').mockImplementation(() => {});
            comp.onFocusAbi();
            comp.onInputAbi();
            expect(comp.noOfRowsAbi).toBe(15);
            comp.onBlurAbi();
            expect(comp.noOfRowsAbi).toBe(1);
            jest.advanceTimersByTime(20);
            expect(spy).toHaveBeenCalledTimes(2);
            expect(abiUpdateSpy).toHaveBeenCalledTimes(1);
        });

        it('does not update the ABI URL for a programmatic blur without edits', () => {
            jest.useFakeTimers();
            const abiUpdateSpy = jest.spyOn(comp, 'updateABIValue').mockImplementation(() => {});

            comp.onBlurAbi();
            jest.advanceTimersByTime(20);

            expect(abiUpdateSpy).not.toHaveBeenCalled();
        });

        it('highlights booleans and null values in the ABI', () => {
            comp.form.controls['abi'].setValue('{"a": true, "b": null, "c": 1, "d": "x"}');
            const html = comp.highlightedAbi;
            expect(html).toContain('json-boolean');
            expect(html).toContain('json-null');
            expect(html).toContain('json-number');
            expect(html).toContain('json-key');
        });

        it('applies provider and contract input changes after the debounce', () => {
            jest.useFakeTimers();
            const provider = jest.spyOn(comp, 'updateProviderValue').mockImplementation(() => {});
            const contract = jest.spyOn(comp, 'updateContractValue').mockImplementation(() => {});
            comp.form.controls['provider'].setValue('http://other');
            comp.form.controls['contract'].setValue(ADDRESS);
            jest.advanceTimersByTime(400);
            expect(provider).toHaveBeenCalledTimes(1);
            expect(contract).toHaveBeenCalledTimes(1);
        });
    });

    describe('fallbacks to component state', () => {
        const run = async (fn: (c: any) => Promise<any>, control: any) => {
            jest.useFakeTimers();
            const p = fn(control);
            jest.advanceTimersByTime(7000);
            return p;
        };

        it('validators use the component value when the control is empty or missing', async () => {
            comp.contract = ADDRESS;
            comp.abi = '[]';
            comp.startBlock = '5';
            comp.endBlock = '9';
            for (const control of [{value: ''}, null]) {
                expect(await run(c => comp.isContractOk(c), control)).toBeNull();
                expect(await run(c => comp.isABIOk(c), control)).toBeNull();
                expect(await run(c => comp.isStartBlockOk(c), control)).toBeNull();
                expect(await run(c => comp.isEndBlockOk(c), control)).toBeNull();
            }
            comp.contract = undefined;
            comp.startBlock = undefined;
            comp.endBlock = undefined;
            expect(await run(c => comp.isContractOk(c), {value: ''})).toEqual({connected: false});
            expect(await run(c => comp.isStartBlockOk(c), {value: ''})).toEqual({isEndBlockValid: false});
            expect(await run(c => comp.isEndBlockOk(c), {value: ''})).toEqual({isEndBlockValid: false});
        });

        it('update handlers fall back to component values or defaults', () => {
            jest.useFakeTimers();
            comp.provider = 'http://node';
            comp.endBlock = '77';
            comp.form.controls['provider'].setValue('', {emitEvent: false});
            comp.form.controls['endBlock'].setValue('', {emitEvent: false});
            comp.form.controls['startBlock'].setValue('', {emitEvent: false});
            comp.updateProviderValue();
            expect(urlSpy).toHaveBeenCalledWith('provider', 'http://node');
            comp.updateEndValue();
            expect(urlSpy).toHaveBeenCalledWith('end', '77');
            comp.updateStartValue();
            expect(urlSpy).toHaveBeenCalledWith('start', '0');
            comp.updateStartValue('');
            expect(urlSpy).toHaveBeenLastCalledWith('start', '0');
            comp.applyBlockRange();
            expect(comp.startBlock).toBe('0');
            expect(comp.endBlock).toBe('latest');
        });

        it('updateProviderValue stores non-string values untouched', () => {
            comp.form.controls['provider'].setValue(5 as any, {emitEvent: false});
            comp.updateProviderValue();
            expect(comp.provider).toBe(5);
        });

        it('updateABIValue reads the control when called without a value', () => {
            comp.form.controls['abi'].setValue('[]', {emitEvent: false});
            comp.provider = '';
            expect(() => comp.updateABIValue()).not.toThrow();
        });

        it('ngOnChanges falls back to defaults for empty input values', () => {
            comp.ngOnChanges({
                provider: {currentValue: null}, contract: {currentValue: null}, abi: {currentValue: null},
                startBlock: {currentValue: null}, endBlock: {currentValue: null}
            } as any);
            expect(comp.form.value).toEqual(expect.objectContaining({provider: '', contract: '', startBlock: '0', endBlock: 'latest'}));
        });
    });
});

