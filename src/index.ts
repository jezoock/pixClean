// The entry of the package (`pixelclean`): the typings of the components. Register the components with the lazy loader
// (`pixelclean/loader`) or import them one by one (`pixelclean/components/pc-editor.js`): see the README.
export type * from './components';

// The engine off the main thread: see "Worker" in the README.
export * from './worker';
