import './engine.test';
import './analysis.test';
import './symbolUsage.test';
import './functionGraph.test';
import './dependencyPaths.test';
import './dependencyImpact.test';
import { testNative } from './native.test';
import { testEntryPoints } from './entryPoints.test';

void testNative().then(testEntryPoints).catch(error => {
  console.error(error);
  process.exitCode = 1;
});

