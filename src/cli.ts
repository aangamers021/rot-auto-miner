#!/usr/bin/env node
import yargs from 'yargs';
import { hideBin } from 'yargs/helpers';
import { isAddress, type Address } from 'viem';
import { newMnemonic, deriveChildren } from './hd.js';
import { listTools } from './mcp.js';
import { runPipeline, showStatus } from './orchestrator.js';

function usage(): never {
  throw new Error('unreachable');
}

async function main(): Promise<void> {
  await yargs(hideBin(process.argv))
    .scriptName('rot-miner')
    .strict()
    .demandCommand(1)
    .command(
      'init',
      'generate a fresh BIP-39 mnemonic and show child addresses',
      (y) =>
        y
          .option('words', { type: 'number', default: 12, choices: [12, 15, 18, 21, 24] })
          .option('count', { type: 'number', default: 10, describe: 'how many children to preview' }),
      async (argv) => {
        const mnemonic = newMnemonic(argv.words as 12 | 15 | 18 | 21 | 24);
        console.log('# paste into .env as MNEMONIC=...');
        console.log(`"${mnemonic}"`);
        console.log('');
        const kids = deriveChildren(mnemonic, { count: argv.count, startIndex: 0 });
        console.log('derived addresses (first is used as funder if FUNDER_FROM_MNEMONIC=true):');
        for (const k of kids) console.log(`  ${k.index.toString().padStart(3, ' ')}  ${k.account.address}  ${k.path}`);
      },
    )
    .command(
      'tools',
      'list tools exposed by the brainrot MCP server',
      () => {},
      async () => {
        const tools = await listTools();
        for (const t of tools) console.log(`${t.name.padEnd(14, ' ')} ${t.description}`);
      },
    )
    .command(
      'status',
      'show status of all child wallets (on-chain + brainrot MCP)',
      () => {},
      async () => showStatus(),
    )
    .command(
      'fund',
      'send ETH from funder to every child that needs it (respects MAX_FUNDER_SPEND_ETH)',
      () => {},
      async () => runPipeline({ phases: ['fund'] }),
    )
    .command(
      'delegate',
      'sign EIP-7702 authorization and broadcast self-tx for every child',
      () => {},
      async () => runPipeline({ phases: ['delegate'] }),
    )
    .command(
      'mine',
      'call brainrot batch_mint for every delegated child with remaining slots',
      (y) =>
        y
          .option('slots', { type: 'number', describe: 'cap slots to mint this run (default = all remaining up to 10)' })
          .option('spam', { type: 'boolean', default: false, describe: 'fire 5 parallel batch_mint with varying counts to race past relayer backlog. safe: contract caps at 10 slots lifetime.' }),
      async (argv) => {
        const slots = argv.slots as number | undefined;
        if (slots !== undefined && (!Number.isInteger(slots) || slots < 1 || slots > 10)) {
          throw new Error(`--slots must be integer 1..10, got ${slots}`);
        }
        await runPipeline({
          phases: ['mine'],
          ...(slots !== undefined ? { maxSlotsPerWallet: slots } : {}),
          ...(argv.spam ? { spam: true } : {}),
        });
      },
    )
    .command(
      'sweep',
      'transfer $ROT from every child to --to (defaults to SWEEP_TO_ADDRESS or funder)',
      (y) => y.option('to', { type: 'string', describe: '0x recipient' }),
      async (argv) => {
        const to = argv.to as string | undefined;
        if (to && !isAddress(to)) throw new Error(`--to is not a valid address: ${to}`);
        runPipeline({ phases: ['sweep'], ...(to ? { sweepTo: to as Address } : {}) });
      },
    )
    .command(
      'run',
      'full pipeline: fund → delegate → mine (sweep optional)',
      (y) =>
        y
          .option('sweep', { type: 'boolean', default: false, describe: 'also sweep $ROT after mine' })
          .option('to', { type: 'string', describe: 'sweep destination if --sweep' })
          .option('slots', { type: 'number', describe: 'cap slots to mint per wallet (default = all remaining)' })
          .option('spam', { type: 'boolean', default: false, describe: 'spam-mint mode: parallel batch_mint with varying counts' }),
      async (argv) => {
        const phases: Array<'fund' | 'delegate' | 'mine' | 'sweep'> = ['fund', 'delegate', 'mine'];
        if (argv.sweep) phases.push('sweep');
        const to = argv.to as string | undefined;
        if (to && !isAddress(to)) throw new Error(`--to is not a valid address: ${to}`);
        const slots = argv.slots as number | undefined;
        if (slots !== undefined && (!Number.isInteger(slots) || slots < 1 || slots > 10)) {
          throw new Error(`--slots must be integer 1..10, got ${slots}`);
        }
        await runPipeline({
          phases,
          ...(to ? { sweepTo: to as Address } : {}),
          ...(slots !== undefined ? { maxSlotsPerWallet: slots } : {}),
          ...(argv.spam ? { spam: true } : {}),
        });
      },
    )
    .fail((msg, err) => {
      if (err) {
        console.error(err.message || err);
      } else {
        console.error(msg);
      }
      process.exit(1);
    })
    .help()
    .parseAsync();
}

main().catch((e) => {
  console.error(e?.stack || e);
  process.exit(1);
});
