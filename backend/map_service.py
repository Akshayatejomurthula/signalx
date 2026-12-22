"""Viewport map tiles and user initiated place search for the local dashboard."""
import asyncio
from functools import lru_cache
import json
import time
from urllib.error import URLError, HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

router = APIRouter(prefix="/api/map")
search_lock = asyncio.Lock()
last_search = 0.0
AGENT = "SmartFlowLocal/1.0 (local traffic simulation dashboard)"


@lru_cache(maxsize=512)
def fetch_tile(z, x, y, day):
    request = Request(f"https://tile.openstreetmap.org/{z}/{x}/{y}.png",
                      headers={"User-Agent": AGENT})
    with urlopen(request, timeout=15) as response:
        return response.read()


@router.get("/tiles/{z}/{x}/{y}.png")
async def tile(z: int, x: int, y: int):
    if not 0 <= z <= 19 or not 0 <= x < 2**z or not 0 <= y < 2**z:
        raise HTTPException(400, "Invalid tile coordinates")
    try:
        data = await asyncio.to_thread(fetch_tile, z, x, y, int(time.time() // 86400))
    except (URLError, HTTPError, TimeoutError, OSError) as exc:
        raise HTTPException(503, "Map tile provider is unavailable") from exc
    return Response(data, media_type="image/png", headers={"Cache-Control": "public, max-age=86400"})


def search_places(query):
    url = "https://nominatim.openstreetmap.org/search?" + urlencode(
        {"q": query, "format": "jsonv2", "limit": 5, "countrycodes": "in"})
    with urlopen(Request(url, headers={"User-Agent": AGENT}), timeout=15) as response:
        return json.load(response)


@router.get("/search")
async def search(q: str = Query(min_length=2, max_length=160)):
    global last_search
    async with search_lock:
        delay = 1.1 - (time.monotonic() - last_search)
        if delay > 0:
            await asyncio.sleep(delay)
        try:
            return await asyncio.to_thread(search_places, q)
        except (URLError, HTTPError, TimeoutError, OSError, ValueError) as exc:
            raise HTTPException(503, "Location search is unavailable") from exc
        finally:
            last_search = time.monotonic()
