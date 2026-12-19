from io import BytesIO
from typing import Annotated, Literal, get_args

from PIL import Image
from pydantic import BaseModel, ConfigDict, Field, TypeAdapter, field_validator

Id = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{1,64}$")]
Mode = Literal["observe", "control", "background"]
ArrowKey = Literal["left", "right", "up", "down"]
ARROW_KEYS = get_args(ArrowKey)
BackgroundKey = Literal[ArrowKey, "enter"]
BACKGROUND_KEYS = get_args(BackgroundKey)
Key = Literal[BackgroundKey, "backspace", "delete"]
Point = Annotated[int, Field(ge=0, le=1000)]
Count = Annotated[int, Field(ge=0, le=2**53 - 1)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Chat(Strict):
    prompt: str = Field(min_length=1, max_length=2000)
    mode: Mode
    chat_id: Id = "default"


class Observe(Strict):
    kind: Literal["observe"] = "observe"


class Click(Strict):
    kind: Literal["click"] = "click"
    x: Point
    y: Point


class TypeText(Strict):
    kind: Literal["type_text"] = "type_text"
    text: str = Field(min_length=1, max_length=64)

    @field_validator("text")
    @classmethod
    def printable(cls, value: str) -> str:
        if not value.isprintable():
            raise ValueError("Only printable text allowed")
        return value


class Press(Strict):
    kind: Literal["press_key"] = "press_key"
    key: Key


class Scroll(Strict):
    kind: Literal["scroll"] = "scroll"
    amount: int = Field(ge=-5, le=5)

    @field_validator("amount")
    @classmethod
    def nonzero(cls, value: int) -> int:
        if not value:
            raise ValueError("Zero scroll")
        return value


class OpenApp(Strict):
    kind: Literal["open_app"] = "open_app"
    app: str = Field(min_length=1, max_length=64, pattern=r"^[\w][\w .-]*$")


Action = Annotated[
    Observe | Click | TypeText | Press | Scroll | OpenApp,
    Field(discriminator="kind"),
]


class Envelope(Strict):
    v: Literal[1]
    session_id: Id


class Hello(Envelope):
    type: Literal["hello"]
    secret: str = Field(max_length=128)
    control: bool
    background: bool = False
    apps: list[Annotated[str, Field(min_length=1, max_length=64)]] = Field(
        default_factory=list, max_length=16
    )


class Paired(Envelope):
    type: Literal["paired"] = "paired"


class Status(Envelope):
    type: Literal["status"]
    run_id: Id
    state: Literal["focus", "ready", "paused", "stale", "denied"]


class Stats(Envelope):
    type: Literal["stats"]
    captured: Count
    transmitted: Count
    bytes: Count


incoming = TypeAdapter(Annotated[Status | Stats, Field(discriminator="type")])


class Ref(Strict):
    sample: Count
    content: Count
    geometry: Count


class Receipt(Strict):
    run_id: Id
    action_id: Id
    outcome: Literal["observed", "changed", "unchanged", "opened", "stale", "unsupported"]
    elapsed_ms: Count


class Frame(Envelope, Ref):
    type: Literal["frame"]
    width: int = Field(ge=1, le=4096)
    height: int = Field(ge=1, le=4096)
    receipt: Receipt | None = None


class Start(Envelope):
    type: Literal["start"] = "start"
    mode: Mode
    run_id: Id


class Finish(Envelope):
    type: Literal["finish"] = "finish"
    run_id: Id


class Order(Envelope):
    type: Literal["action"] = "action"
    action_id: Id
    run_id: Id
    reference: Ref | None
    action: Action


def decode(packet: bytes) -> Frame:
    n = int.from_bytes(packet[:4], "big")
    if not 0 < n <= 2048 or len(packet) > 4_000_000:
        raise ValueError("Frame size")
    f = Frame.model_validate_json(packet[4 : 4 + n])
    with Image.open(BytesIO(packet[4 + n :]), formats=["JPEG"]) as image:
        if image.size != (f.width, f.height) or f.width * f.height > 5_000_000:
            raise ValueError("Invalid dimensions")
        image.load()
    return f
