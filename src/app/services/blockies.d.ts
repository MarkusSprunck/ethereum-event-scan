declare module 'blockies' {
    interface BlockiesOptions {
        seed?: string;
        size?: number;
        scale?: number;
        color?: string;
        bgcolor?: string;
        spotcolor?: string;
    }

    function blockies(options?: BlockiesOptions): HTMLCanvasElement;

    export default blockies;
}
