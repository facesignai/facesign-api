import nodeFetch from "node-fetch"
import Client from "../src/client"
import {
  FSConversationNode,
  FSEnterEmailNode,
  FSEnterEmailOutcome,
  FSNode,
  FSNodeType,
  FSPermissionsNode,
  FSPermissionsOutcome,
  FSVerbatimText,
} from "../src/api-endpoints"

jest.mock("node-fetch", () => jest.fn())

const mockFetch = nodeFetch as unknown as jest.Mock

const sentFlow = async (flow: FSNode[]) => {
  const client = new Client({ auth: "sk_test_key" })
  await client.session.create({ metadata: {}, flow })

  const [, init] = mockFetch.mock.calls[0]
  return init.body as string
}

// A flow as customers write it today: no node carries `verbatim`.
const flowWithoutVerbatim: FSNode[] = [
  { id: "start", type: FSNodeType.START, outcome: "permissions" },
  {
    id: "permissions",
    type: FSNodeType.PERMISSIONS,
    prompt: "Say: Please enable your camera.",
    permissions: { camera: true, microphone: true },
    outcomes: {
      [FSPermissionsOutcome.PERMISSIONS_GRANTED]: "greeting",
      [FSPermissionsOutcome.PERMISSIONS_DENIED]: "end",
    },
  },
  {
    id: "greeting",
    type: FSNodeType.CONVERSATION,
    prompt: "Say: Hello! What's your name?",
    outcomes: [{ id: "named", targetNodeId: "email", condition: "" }],
  },
  {
    id: "email",
    type: FSNodeType.ENTER_EMAIL,
    prompt: "Could you please enter your email?",
    outcomes: {
      [FSEnterEmailOutcome.EMAIL_ENTERED]: "end",
      [FSEnterEmailOutcome.CANCELED]: "end",
    },
  },
  { id: "end", type: FSNodeType.END },
]

// The request body the client sent for `flowWithoutVerbatim` before the
// `verbatim` field existed, captured by running this case on that code.
const bodyBeforeVerbatim =
  '{"metadata":{},"flow":[{"id":"start","type":"start","outcome":"permissions"},' +
  '{"id":"permissions","type":"permissions","prompt":"Say: Please enable your camera.",' +
  '"permissions":{"camera":true,"microphone":true},' +
  '"outcomes":{"permissionsGranted":"greeting","permissionsDenied":"end"}},' +
  '{"id":"greeting","type":"conversation","prompt":"Say: Hello! What\'s your name?",' +
  '"outcomes":[{"id":"named","targetNodeId":"email","condition":""}]},' +
  '{"id":"email","type":"enter_email","prompt":"Could you please enter your email?",' +
  '"outcomes":{"emailEntered":"end","canceled":"end"}},' +
  '{"id":"end","type":"end"}]}'

describe("verbatim node text", () => {
  beforeEach(() => {
    mockFetch.mockReset()
    mockFetch.mockResolvedValue({
      ok: true,
      status: 200,
      statusText: "OK",
      text: async () =>
        JSON.stringify({
          session: { id: "sess_1", createdAt: 0, status: "created" },
          clientSecret: { secret: "cs_1", expiresAt: 0 },
        }),
    })
  })

  it("sends a flow without verbatim exactly as before", async () => {
    expect(await sentFlow(flowWithoutVerbatim)).toBe(bodyBeforeVerbatim)
  })

  it("sends verbatim as written on the three speaking node types", async () => {
    const verbatim: FSVerbatimText = {
      en: "Hello! What's your name?",
      it: "Buongiorno! Come si chiama?",
    }
    // The field is part of the typed contract on exactly these three nodes.
    const typed: [
      FSConversationNode["verbatim"],
      FSEnterEmailNode["verbatim"],
      FSPermissionsNode["verbatim"]
    ] = [verbatim, verbatim, undefined]
    expect(typed).toHaveLength(3)
    const flow = flowWithoutVerbatim.map((node) =>
      node.type === FSNodeType.CONVERSATION ||
      node.type === FSNodeType.ENTER_EMAIL ||
      node.type === FSNodeType.PERMISSIONS
        ? { ...node, verbatim }
        : node
    )

    const body = JSON.parse(await sentFlow(flow)) as { flow: FSNode[] }

    expect(body.flow).toEqual(flow)
    expect(
      body.flow.filter((node) => "verbatim" in node).map((node) => node.id)
    ).toEqual(["permissions", "greeting", "email"])
  })
})
