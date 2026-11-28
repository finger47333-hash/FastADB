const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");

const projectRoot = path.resolve(__dirname, "..");
const sourcePackage = require(path.join(projectRoot, "package.json"));
const electronVersion = require(path.join(projectRoot, "node_modules", "electron", "package.json")).version;
const filesToCopy = ["index.html", "src", "assets"];

async function prepareCleanBuildDirectory() {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "fastadb-build-"));
  for (const file of filesToCopy) {
    await fs.cp(path.join(projectRoot, file), path.join(tempRoot, file), { recursive: true });
  }

  const appPackage = {
    name: sourcePackage.name,
    version: sourcePackage.version,
    description: sourcePackage.description,
    main: sourcePackage.main,
    author: sourcePackage.author,
    license: sourcePackage.license,
    devDependencies: { electron: electronVersion },
    build: {
      ...sourcePackage.build,
      directories: {
        ...sourcePackage.build.directories,
        output: path.join(projectRoot, sourcePackage.build.directories.output)
      }
    }
  };
  await fs.writeFile(path.join(tempRoot, "package.json"), `${JSON.stringify(appPackage, null, 2)}\n`);
  return tempRoot;
}

async function runBuilder(projectDir) {
  const builderCli = path.join(projectRoot, "node_modules", "electron-builder", "cli.js");
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [builderCli, "--win", "nsis"], {
      cwd: projectDir,
      stdio: "inherit",
      windowsHide: true
    });
    child.once("error", reject);
    child.once("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Windows installer build exited with code ${code}.`));
    });
  });
}

async function main() {
  const projectDir = await prepareCleanBuildDirectory();
  try {
    await runBuilder(projectDir);
  } finally {
    await fs.rm(projectDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
