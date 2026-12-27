// The test instance for shell scripts (tests/serve.sh, tests/api/run.sh):
//
//   node tests/app/cli.ts server-env   shell `export` lines for the app server
//   node tests/app/cli.ts origin       the app origin
//   node tests/app/cli.ts mode         disposable | target
//   node tests/app/cli.ts describe     a summary without keys, for logs
//
// The instance comes from STOCK_STACK_DIR or STOCK_TEST_TARGET (instance.ts);
// a target is verified before anything is printed. Exit status 2 and one
// line on stderr when the configuration is refused.
import { testInstance } from './instance.ts'

const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`

try {
  const instance = testInstance()
  const command = process.argv[2]
  if (command === 'server-env') {
    const exports: Record<string, string> = {
      ...instance.env,
      STOCK_TEST_PORT: String(instance.port),
      STOCK_TEST_ORIGIN: instance.appOrigin,
      STOCK_TEST_INSTANCE: instance.name,
      STOCK_DIST_DIR: `.stock-test/${instance.name}/next`,
    }
    for (const [name, value] of Object.entries(exports)) {
      if (!/^[A-Z][A-Z0-9_]*$/.test(name)) throw new Error('invalid variable name')
      console.log(`export ${name}=${quote(value)}`)
    }
  } else if (command === 'origin') {
    console.log(instance.appOrigin)
  } else if (command === 'mode') {
    console.log(instance.mode)
  } else if (command === 'describe') {
    console.log(
      `${instance.name}: ${instance.mode} ${instance.stackDir}, app ${instance.appOrigin}, ` +
        `${instance.installation.auth ? `deployment ${instance.installation.customerId} (${instance.installation.auth.cookieMode})` : 'rhino-legacy'}, ` +
        `labels ${instance.installation.stockOrigin}, brand "${instance.branding.productName}", supabase ${instance.supabase.apiUrl}`
    )
  } else {
    throw new Error('usage: cli.ts server-env|origin|mode|describe')
  }
} catch (error) {
  console.error(`[test-instance] ${(error as Error).message}`)
  process.exit(2)
}
