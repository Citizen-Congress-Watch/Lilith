const assert = require('node:assert/strict')
const { test } = require('node:test')
const { randomBytes } = require('node:crypto')
const { IncomingMessage, ServerResponse } = require('node:http')
const { Duplex } = require('node:stream')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Run the actual TS configuration with the project's existing TypeScript dependency.
require.extensions['.ts'] = (module, filename) => {
  // Image generation is unrelated to auth; do not load native sharp or cloud clients.
  if (filename.endsWith('/proposal-image-thumbnail.ts')) {
    module.exports = {
      proposalImageThumbnailHandler() {
        throw new Error('Unexpected thumbnail request in security test')
      },
    }
    return
  }
  const result = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  })
  module._compile(result.outputText, filename)
}
// Load all Keystone modules in the same mode as the deployed service.
process.env.NODE_ENV = 'production'
const {
  createSystem,
  initConfig,
  createExpressServer,
} = require('@keystone-6/core/system')
const { graphql, validateSchema } = require('graphql')
const Iron = require('@hapi/iron')
const root = path.resolve(__dirname, '..')
process.env.CMS_ORIGIN = 'https://cms.example.com'
function load(strategy) {
  process.env.ACCESS_CONTROL_STRATEGY = strategy
  process.env.IS_CACHE_ENABLED = 'false'
  for (const filename of Object.keys(require.cache)) {
    if (filename.startsWith(root + path.sep) && filename.endsWith('.ts'))
      delete require.cache[filename]
  }
  return require('../keystone.ts').default
}
function identity(role, id = '1') {
  return { listKey: 'User', itemId: id, data: { id, name: 'same-name', role } }
}

// Exercise Keystone's real HTTP middleware without opening a network port.
function request(app, { method, headers, body }) {
  return new Promise((resolve, reject) => {
    const socket = new Duplex({
      read() {},
      write(chunk, encoding, done) {
        done()
      },
    })
    const req = new IncomingMessage(socket)
    req.method = method
    req.url = '/api/graphql'
    req.complete = true
    req.headers = Object.fromEntries(
      Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value])
    )
    if (body) req.headers['content-length'] = String(Buffer.byteLength(body))
    const res = new ServerResponse(req)
    res.assignSocket(socket)
    const chunks = []
    for (const method of ['write', 'end']) {
      const original = res[method]
      res[method] = function (chunk, ...args) {
        if (typeof chunk === 'string' || Buffer.isBuffer(chunk))
          chunks.push(Buffer.from(chunk))
        return original.call(this, chunk, ...args)
      }
    }
    res.on('error', reject)
    res.on('finish', () => {
      socket.destroy()
      resolve({
        status: res.statusCode,
        headers: new Headers(res.getHeaders()),
        json: () => JSON.parse(Buffer.concat(chunks).toString()),
      })
    })
    req.push(body || null)
    if (body) req.push(null)
    app(req, res)
  })
}

test('production GQL handles Watchmoney preflights and queries without allowing credentials or writes', async () => {
  let server
  try {
    const config = initConfig(load('gql'))
    class NoDatabaseClient {}
    const system = createSystem(config)
    const { context } = system.getKeystone({
      PrismaClient: NoDatabaseClient,
      Prisma: {},
    })
    server = await createExpressServer(config, system.graphQLSchema, context)
    const origin = 'https://watchmoney.ccw.org.tw'
    const preflight = await request(server.expressServer, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'content-type',
      },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin)
    assert.match(preflight.headers.get('access-control-allow-methods'), /POST/)
    assert.match(
      preflight.headers.get('access-control-allow-headers'),
      /Content-Type/i
    )
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null)
    assert.match(preflight.headers.get('vary'), /Origin/)

    for (const untrusted of [
      'https://example.com',
      'https://watchmoney.ccw.org.tw.example.com',
      'http://watchmoney.ccw.org.tw',
      'null',
    ]) {
      const denied = await request(server.expressServer, {
        method: 'OPTIONS',
        headers: {
          Origin: untrusted,
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'content-type',
        },
      })
      assert.equal(denied.headers.get('access-control-allow-origin'), null)
    }
    const post = (query) =>
      request(server.expressServer, {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          Accept: 'application/graphql-response+json',
        },
        body: JSON.stringify({ query }),
      })
    const query = await post('{ __typename }')
    assert.equal(query.status, 200)
    assert.equal(query.headers.get('access-control-allow-origin'), origin)
    assert.equal(query.headers.get('access-control-allow-credentials'), null)
    assert.deepEqual(await query.json(), { data: { __typename: 'Query' } })
    const mutation = await post('mutation { createProposal(data: {}) { id } }')
    assert.equal(mutation.status, 400)
    assert.ok((await mutation.json()).errors.length)
    // Public CORS must not extend to the authenticated CMS or preview service.
    assert.equal(load('cms').server.cors, undefined)
    assert.equal(load('preview').server.cors, undefined)
  } finally {
    if (server) {
      await server.apolloServer.stop()
    }
  }
})

test('configured READr test origin can read GQL, without credentials, writes or CMS access', async () => {
  let server
  const previous = process.env.PUBLIC_GQL_ALLOWED_ORIGINS
  try {
    process.env.PUBLIC_GQL_ALLOWED_ORIGINS = 'https://watchmoney.ccw.org.tw,https://readr-media.github.io'
    const config = initConfig(load('gql'))
    const system = createSystem(config)
    const { context } = system.getKeystone({ PrismaClient: class {}, Prisma: {} })
    server = await createExpressServer(config, system.graphQLSchema, context)
    const origin = 'https://readr-media.github.io'
    const preflight = await request(server.expressServer, {
      method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' },
    })
    assert.equal(preflight.status, 204)
    assert.equal(preflight.headers.get('access-control-allow-origin'), origin)
    assert.equal(preflight.headers.get('access-control-allow-credentials'), null)
    const denied = await request(server.expressServer, {
      method: 'OPTIONS', headers: { Origin: 'https://readr-media.github.io.example.com', 'Access-Control-Request-Method': 'POST' },
    })
    assert.equal(denied.headers.get('access-control-allow-origin'), null)
    const post = query => request(server.expressServer, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) })
    assert.deepEqual(await (await post('{ __typename }')).json(), { data: { __typename: 'Query' } })
    assert.equal((await post('mutation { createProposal(data: {}) { id } }')).status, 400)
    assert.equal(load('cms').server.cors, undefined)
    assert.equal(load('preview').server.cors, undefined)
    for (const invalid of ['*', 'http://readr-media.github.io', 'https://readr-media.github.io/path', 'https://u:p@readr-media.github.io']) {
      process.env.PUBLIC_GQL_ALLOWED_ORIGINS = invalid
      assert.throws(() => load('gql'), /exact HTTPS origins/)
    }
  } finally {
    if (previous === undefined) delete process.env.PUBLIC_GQL_ALLOWED_ORIGINS
    else process.env.PUBLIC_GQL_ALLOWED_ORIGINS = previous
    if (server) await server.apolloServer.stop()
  }
})

for (const strategy of ['gql', 'preview']) {
  test(`${strategy}: all lists deny writes, accounts/auth are hidden, GraphQL rejects writes`, async () => {
    const config = load(strategy)
    assert.equal(config.session, undefined)
    assert.equal(config.ui.isDisabled, true)
    for (const [name, list] of Object.entries(config.lists)) {
      for (const session of [
        undefined,
        identity('admin'),
        { data: { role: 'admin' } },
      ]) {
        for (const operation of ['create', 'update', 'delete']) {
          assert.equal(
            await list.access.operation[operation]({ session }),
            false,
            `${name}.${operation}`
          )
        }
      }
    }
    const { graphQLSchema: schema } = createSystem(initConfig(config))
    assert.deepEqual(validateSchema(schema), [])
    assert.deepEqual(Object.keys(schema.getMutationType().getFields()), [
      '_readOnly',
    ])
    assert.equal(schema.getQueryType().getFields().users, undefined)
    assert.equal(schema.getQueryType().getFields().authenticatedItem, undefined)
    const query = await graphql({ schema, source: '{ __typename }' })
    assert.equal(query.data.__typename, 'Query')
    for (const source of [
      'mutation { createRecognitionImage(data: {}) { id } }',
      'mutation { updateRecognitionStatus(where: {id:"1"}, data: {}) { id } }',
      'mutation { deleteProposal(where: {id:"1"}) { id } }',
      'mutation { createUser(data: {name:"attacker"}) { id } }',
      'mutation { authenticateUserWithPassword(email:"a",password:"b") { __typename } }',
      'mutation { createInitialUser(data: {}) { id } }',
      'mutation { alias: _readOnly }',
    ]) {
      const result = await graphql({ schema, source })
      assert.ok(result.errors?.length, source)
    }
    // Building Keystone's real context catches incompatibilities with omitted mutations.
    class NoDatabaseClient {}
    const context = createSystem(initConfig(config)).getKeystone({
      PrismaClient: NoDatabaseClient,
      Prisma: {},
    }).context
    await assert.rejects(async () =>
      context.db.Proposal.createOne({ data: {} })
    )
  })
}

test('CMS rejects anonymous/invalid identities and enforces account ownership and role controls', async () => {
  const config = load('cms')
  const access = require('../access.ts')
  const { graphQLSchema: schema } = createSystem(initConfig(config))
  assert.deepEqual(validateSchema(schema), [])
  assert.equal(
    schema.getMutationType().getFields().authenticateUserWithPassword,
    undefined
  )
  assert.ok(schema.getMutationType().getFields().endSession)
  assert.ok(schema.getQueryType().getFields().authenticatedItem)
  assert.equal(
    schema.getType('UserCreateInput').getFields().password,
    undefined
  )
  assert.equal(
    schema.getType('UserUpdateInput').getFields().password,
    undefined
  )
  assert.equal(
    schema.getMutationType().getFields().createInitialUser,
    undefined
  )
  for (const list of Object.values(config.lists)) {
    const operations = list.access.operation
    for (const operation of ['create', 'update', 'delete']) {
      const check =
        typeof operations === 'function' ? operations : operations[operation]
      for (const session of [
        undefined,
        {},
        { data: { role: 'admin' } },
        { ...identity('admin'), itemId: '2' },
        ...[0, -1, 1.5, NaN, Infinity, true, {}, ['1'], '01', '1.0'].map(
          (itemId) => ({ ...identity('admin'), itemId })
        ),
        { ...identity('admin'), listKey: 'Other' },
      ]) {
        assert.equal(await check({ session }), false)
      }
    }
  }
  assert.equal(access.gqlReadOnly()({ session: identity('editor') }), true)
  assert.equal(
    access.gqlReadAndCreate().create({ session: identity('editor') }),
    false
  )
  assert.equal(
    access.gqlReadAndCreate().create({ session: identity('moderator') }),
    true
  )
  assert.deepEqual(
    access.userUpdateFilter({ session: identity('editor', '7') }),
    { id: { equals: '7' } }
  )
  assert.deepEqual(
    access.userUpdateFilter({ session: identity('moderator') }),
    {
      AND: [
        { role: { not: { equals: 'admin' } } },
        { isProtected: { equals: false } },
      ],
    }
  )
  for (const field of ['role', 'isProtected', 'isActive', 'googleSubject']) {
    const definition = config.lists.User.fields[field]({
      listKey: 'User',
      fieldKey: field,
      lists: {},
      provider: 'postgresql',
    })
    for (const operation of ['create', 'update']) {
      assert.equal(
        definition.access[operation]({ session: identity('editor') }),
        false
      )
      assert.equal(
        definition.access[operation]({ session: identity('moderator') }),
        false
      )
      assert.equal(
        definition.access[operation]({ session: identity('admin') }),
        true
      )
    }
  }
  // A member must not be able to move their account to another Google email.
  const email = config.lists.User.fields.email({
    listKey: 'User',
    fieldKey: 'email',
    lists: {},
    provider: 'postgresql',
  })
  for (const role of ['contributor', 'editor', 'moderator', 'admin']) {
    assert.equal(
      email.access.update({ session: identity(role) }),
      role === 'admin'
    )
  }
})

test('session secrets fail closed; forged cookies/Bearer tokens and rotated tokens are rejected', async () => {
  load('cms')
  const {
    validateSessionSecret,
    readAccessControlStrategy,
    readSessionMaxAge,
  } = require('../security-config.ts')
  for (const value of [
    '',
    'short',
    'x'.repeat(64),
    'default_session_secret_and_it_should_be_more_than_32_characters',
  ]) {
    assert.throws(() => validateSessionSecret(value))
  }
  assert.throws(() => readAccessControlStrategy('typo'))
  for (const value of ['0', '-1', 'NaN', 'Infinity', '1.5', '100abc'])
    assert.throws(() => readSessionMaxAge(value))
  const { createCmsSession } = require('../session.ts')
  delete process.env.CMS_SESSION_SECRET
  process.env.SESSION_SECRET = randomBytes(48).toString('hex')
  assert.throws(() => createCmsSession().initialize(), /CMS_SESSION_SECRET/)
  const config = load('cms')
  assert.throws(
    () => config.server.extendExpressApp({}, {}),
    /CMS_SESSION_SECRET/
  )
  process.env.CMS_SESSION_SECRET = randomBytes(48).toString('hex')
  process.env.NODE_ENV = 'production'
  const { session } = createCmsSession()
  let setCookie
  const token = await session.start({
    data: {
      auth: 'google-v1',
      listKey: 'User',
      itemId: '1',
      googleSubject: 'google-1',
      email: 'member@example.com',
    },
    context: {
      res: {
        getHeader() {},
        setHeader: (name, value) => {
          setCookie = value.join('; ')
        },
      },
    },
  })
  assert.match(setCookie, /HttpOnly/)
  assert.match(setCookie, /Secure/)
  assert.match(setCookie, /SameSite=Lax/)
  const get = (candidate, bearer = false) =>
    session.get({
      context: {
        sudo: () => ({
          db: {
            User: {
              findOne: async () => ({
                id: 1,
                name: 'User',
                role: 'admin',
                isActive: true,
                googleSubject: 'google-1',
                email: 'member@example.com',
              }),
            },
          },
        }),
        req: {
          headers: bearer
            ? { authorization: `Bearer ${candidate}` }
            : {
                host: 'cms.example.com',
                cookie: `__Host-ly-budget-session=${candidate}`,
              },
        },
      },
    })
  assert.equal((await get(token)).itemId, '1')
  const forged = await Iron.seal(
    { listKey: 'User', itemId: '1', data: { role: 'admin' } },
    'default_session_secret_and_it_should_be_more_than_32_characters',
    Iron.defaults
  )
  for (const candidate of [
    forged,
    JSON.stringify(identity('admin')),
    token.slice(0, -1) + 'X',
  ]) {
    assert.equal(await get(candidate), undefined)
    assert.equal(await get(candidate, true), undefined)
  }
  process.env.CMS_SESSION_SECRET = randomBytes(48).toString('hex')
  const rotated = createCmsSession().session
  assert.equal(
    await rotated.get({
      context: { req: { headers: { authorization: `Bearer ${token}` } } },
    }),
    undefined
  )
})

test('anonymous CMS GraphQL mutations fail before reaching the database', async () => {
  const config = load('cms')
  class NoDatabaseClient {}
  const { context } = createSystem(initConfig(config)).getKeystone({
    PrismaClient: NoDatabaseClient,
    Prisma: {},
  })
  for (const source of [
    'mutation { createRecognitionImage(data: {}) { id } }',
    'mutation { updateRecognitionStatus(where: {id:"1"}, data: {}) { id } }',
    'mutation { deleteProposal(where: {id:"1"}) { id } }',
    'mutation { createUser(data: {}) { id } }',
    'mutation { updateUsers(data: [{where: {id:"1"}, data: {role:"admin"}}]) { id } }',
  ]) {
    const result = await context.graphql.raw({ query: source })
    assert.ok(result.errors?.length, source)
    assert.ok(
      result.errors.every(
        (error) => error.extensions.code === 'KS_ACCESS_DENIED'
      ),
      JSON.stringify(result.errors)
    )
  }
})

test('Keystone request context never trusts injected session objects or token parameters', async () => {
  const config = load('cms')
  class NoDatabaseClient {}
  const { context } = createSystem(initConfig(config)).getKeystone({
    PrismaClient: NoDatabaseClient,
    Prisma: {},
  })
  for (const injected of [
    { session: identity('admin'), body: { session: identity('admin') } },
    { query: { token: JSON.stringify(identity('admin')) } },
    {
      headers: { authorization: 'Bearer ' + JSON.stringify(identity('admin')) },
    },
    {
      headers: {
        cookie: '__Host-ly-budget-session=' + JSON.stringify(identity('admin')),
      },
    },
  ]) {
    const req = {
      ...injected,
      method: 'POST',
      headers: {
        host: 'cms.example.com',
        origin: process.env.CMS_ORIGIN,
        ...injected.headers,
      },
    }
    const requestContext = await context.withRequest(req)
    assert.equal(requestContext.session, undefined)
    const result = await requestContext.graphql.raw({
      query:
        'mutation { updateUser(where: {id:"1"}, data: {role:"admin"}) { id } }',
    })
    assert.ok(result.errors?.length)
    assert.ok(
      result.errors.every(
        (error) => error.extensions.code === 'KS_ACCESS_DENIED'
      )
    )
  }
})

for (const itemId of [1, '1']) {
  test(`authenticated ${typeof itemId} IDs can access CMS, reload roles and reject deleted users`, async () => {
    const config = load('cms')
    process.env.CMS_SESSION_SECRET = randomBytes(32).toString('hex')
    const token = await config.session.start({
      data: {
        ...identity('admin'),
        itemId,
        auth: 'google-v1',
        googleSubject: 'google-1',
        email: 'member@example.com',
      },
      context: { res: { getHeader() {}, setHeader() {} } },
    })
    const context = {
      req: {
        headers: {
          host: 'cms.example.com',
          cookie: `__Host-ly-budget-session=${token}`,
        },
      },
      sudo: () => ({
        db: {
          User: {
            findOne: async ({ where }) => {
              assert.equal(where.id, String(itemId))
              return {
                id: '1',
                name: 'same-name',
                role: 'contributor',
                isActive: true,
                googleSubject: 'google-1',
                email: 'member@example.com',
              }
            },
          },
        },
      }),
    }
    const session = await config.session.get({ context })
    assert.equal(session.data.role, 'contributor')
    const access = require('../access.ts')
    assert.equal(await config.ui.isAccessAllowed({ session }), true)
    assert.equal(access.isAdmin({ session }), false)
    context.sudo = () => ({
      db: {
        User: {
          findOne: async () => ({
            id: '1',
            role: 'admin',
            isActive: true,
            googleSubject: 'google-1',
            email: 'member@example.com',
          }),
        },
      },
    })
    const adminSession = await config.session.get({ context })
    assert.equal(
      await config.ui.isAccessAllowed({ session: adminSession }),
      true
    )
    assert.equal(access.isAdmin({ session: adminSession }), true)
    assert.equal(
      access.isAdmin({ session: { ...adminSession, itemId: 2 } }),
      false
    )
    context.sudo = () => ({ db: { User: { findOne: async () => null } } })
    assert.equal(await config.session.get({ context }), undefined)
  })
}
