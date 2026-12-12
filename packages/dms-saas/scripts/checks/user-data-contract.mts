import { readdirSync, readFileSync } from "node:fs";

const SOURCE_ROOTS = [
  new URL("../../src/", import.meta.url),
  new URL("../../../interface-dms-saas/src/", import.meta.url),
];
const CONTRACT_TEST = new URL(
  "../../test/user-data-contract.test.ts",
  import.meta.url,
);
const TABLE_FILE = /\.table\.ts$/;
const REGISTERED_TABLE = /@RegisterTable\([^)]*\)\s*export class (\w+)/g;
const CONTRACT_TABLES = /tables:\s*\[([^\]]*)\]/g;
const IDENTIFIER = /\w+/g;
const CONTRACT_COUNT = 2;

function registeredTables(root: URL): string[] {
  return readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => TABLE_FILE.test(file))
    .flatMap((file) => [
      ...readFileSync(new URL(file, root), "utf8").matchAll(REGISTERED_TABLE),
    ])
    .map(([, name]) => name);
}

/**
 * Every table class either package registers with `@RegisterTable` sits in
 * exactly one of the two `assertUserDataContract` calls of the user data
 * contract test, so a table added later is declared `erased` or `none` rather
 * than left unscanned.
 */
export function userDataContractFailures(): string[] {
  const contracts = [
    ...readFileSync(CONTRACT_TEST, "utf8").matchAll(CONTRACT_TABLES),
  ].map(([, tables]): string[] => tables.match(IDENTIFIER) ?? []);
  if (contracts.length !== CONTRACT_COUNT) {
    return [
      `test/user-data-contract.test.ts must hold ${CONTRACT_COUNT} assertUserDataContract calls, each with a tables list`,
    ];
  }
  return SOURCE_ROOTS.flatMap(registeredTables).flatMap((name) => {
    const listings = contracts.filter((tables) => tables.includes(name));
    return listings.length === 1
      ? []
      : [
          `${name} is registered with @RegisterTable and listed in ${listings.length} of the tables lists of test/user-data-contract.test.ts, not exactly one`,
        ];
  });
}
