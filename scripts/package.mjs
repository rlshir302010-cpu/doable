// Packages the built app into out/Doable-win32-x64/Doable.exe.
import { packager } from '@electron/packager';

const paths = await packager({
  dir: '.',
  out: 'out',
  overwrite: true,
  platform: 'win32',
  arch: 'x64',
  name: 'Doable',
  executableName: 'Doable',
  icon: 'build/icon.ico',
  asar: true,
  // Only the Electron shell, the built web app and the icons are needed at runtime.
  ignore: (file) => file !== '' && !/^\/(package\.json|electron(\/.*)?|dist(\/.*)?|build(\/.*)?)$/.test(file),
  win32metadata: { CompanyName: 'Doable', FileDescription: 'Doable', ProductName: 'Doable', InternalName: 'Doable' },
});
console.log('Packaged:', paths.join(', '));
