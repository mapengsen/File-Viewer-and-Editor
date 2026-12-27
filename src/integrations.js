const vscode = require('vscode');
const path = require('node:path');

function integrationContext(context, name) {
  const extensionUri = vscode.Uri.joinPath(context.extensionUri, 'integrations', name);
  const extensionPath = path.join(context.extensionPath, 'integrations', name);
  return new Proxy(context, {
    get(target, property) {
      if (property === 'extensionUri') return extensionUri;
      if (property === 'extensionPath') return extensionPath;
      if (property === 'asAbsolutePath') return relativePath => path.join(extensionPath, relativePath);
      return Reflect.get(target, property, target);
    }
  });
}

async function registerFileIntegrations(context) {
  const images = require('../integrations/image-details/dist/extension');
  const office = require('../integrations/office-viewer/out/extension');
  await Promise.all([
    Promise.resolve(images.activate(integrationContext(context, 'image-details'))),
    office.activate(integrationContext(context, 'office-viewer'))
  ]);
}

module.exports = { registerFileIntegrations };
