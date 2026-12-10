import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resolveShard } from "./resolveShard.ts";

function resolveWordsDir(): string {
  const candidates = [
    fileURLToPath(new URL("../words", import.meta.url)),
    fileURLToPath(new URL("../../words", import.meta.url)),
    path.resolve(process.cwd(), "words"),
    path.resolve(process.cwd(), "server/words"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "adjectives.txt"))) {
      return dir;
    }
  }
  return path.resolve(process.cwd(), "words");
}

const wordsDir = resolveWordsDir();

let adjectives = fs
  .readFileSync(path.join(wordsDir, "adjectives.txt"))
  .toString()
  .split(/\r?\n/);
const nouns = fs
  .readFileSync(path.join(wordsDir, "nouns.txt"))
  .toString()
  .split(/\r?\n/);
const verbs = fs
  .readFileSync(path.join(wordsDir, "verbs.txt"))
  .toString()
  .split(/\r?\n/);
const randomElement = (array: string[]) =>
  array[Math.floor(Math.random() * array.length)];

export function makeRoomName(shard: number | undefined) {
  let filteredAdjectives = adjectives;
  if (shard) {
    // Filter the adjective list by shard
    filteredAdjectives = adjectives.filter(
      (adj) => resolveShard(adj) === Number(shard),
    );
  }
  const adjective = randomElement(filteredAdjectives);
  const noun = randomElement(nouns);
  const verb = randomElement(verbs);
  return `${adjective}-${noun}-${verb}`;
}

export function makeUserName() {
  return `${capFirst(randomElement(adjectives))} ${capFirst(
    randomElement(nouns),
  )}`;
}

function capFirst(string: string) {
  return string.charAt(0).toUpperCase() + string.slice(1);
}
