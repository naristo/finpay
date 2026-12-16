import math
import re
from dataclasses import dataclass
from pathlib import Path

TOKEN = re.compile(r"[a-z0-9]{2,}")
KNOWLEDGE_DIR = Path(__file__).resolve().parent / "knowledge"


@dataclass(frozen=True)
class Passage:
    id: str
    title: str
    body: str
    source: str

    def as_dict(self) -> dict:
        return {"id": self.id, "title": self.title, "source": self.source}


class KnowledgeBase:
    def __init__(self) -> None:
        self.passages = load_passages()

    def search(self, query: str, limit: int = 3) -> list[Passage]:
        query_terms = tokens(query)
        document_frequency = {}
        for term in set(query_terms):
            document_frequency[term] = sum(1 for passage in self.passages if term in set(tokens(f"{passage.title} {passage.body}")))
        scored = [(lexical_score(query_terms, passage, len(self.passages), document_frequency), passage) for passage in self.passages]
        scored.sort(key=lambda item: item[0], reverse=True)
        chosen = [passage for score, passage in scored if score > 0][:limit]
        if chosen:
            return chosen
        return self.passages[:1]

    def format_context(self, passages: list[Passage]) -> str:
        blocks = []
        for passage in passages:
            blocks.append(f"[{passage.title}] ({passage.source})\n{passage.body}")
        return "\n\n".join(blocks)


def load_passages() -> list[Passage]:
    passages: list[Passage] = []
    for path in sorted(KNOWLEDGE_DIR.glob("*.md")):
        text = path.read_text(encoding="utf-8")
        sections = re.split(r"(?m)^#\s+", text)
        for section in sections:
            cleaned = section.strip()
            if not cleaned:
                continue
            lines = cleaned.splitlines()
            title = lines[0].strip()
            body = "\n".join(lines[1:]).strip() or title
            passages.append(Passage(
                id=f"{path.stem}:{slug(title)}",
                title=title,
                body=body,
                source=path.name,
            ))
    return passages


def lexical_score(query_terms: list[str], passage: Passage, corpus_size: int, document_frequency: dict[str, int]) -> float:
    if not query_terms:
        return 0
    title_set = set(tokens(passage.title))
    body_counts: dict[str, int] = {}
    for term in tokens(passage.body):
        body_counts[term] = body_counts.get(term, 0) + 1
    score = 0.0
    for term in query_terms:
        rarity = 1 + math.log((1 + corpus_size) / (1 + document_frequency.get(term, 0)))
        if term in title_set:
            score += 2.5 * rarity
        count = body_counts.get(term, 0)
        if count:
            score += (1 + math.log(count)) * rarity
    return score


def tokens(text: str) -> list[str]:
    return TOKEN.findall(text.lower())


def slug(text: str) -> str:
    return "-".join(tokens(text)[:6]) or "section"
