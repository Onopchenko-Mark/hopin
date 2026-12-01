import { useEffect, useRef } from "react";
import mapboxgl from "mapbox-gl";
import { useUserStore } from "@/stores/UserStore";
import { useGroupStore } from "@/stores/GroupStore";
import { centerOnLocation, useMapStore } from "@/stores/MapStore";
import { User } from "@/types/user";
import { avatarSrc } from "@/lib/avatar";
import { CROWN } from "@/lib/crown";

// A marker and what its element was built from
type Placed = { marker: mapboxgl.Marker; look: string };

// Keeps one marker per member with a location: the driver's car or an
// avatar. Markers are only rebuilt when their look changes; a move only
// updates the position, and a new heading only turns the car.
export const useUserMarkers = () => {
  const placed = useRef(new Map<string, Placed>());

  const user = useUserStore((s) => s.user);
  const members = useGroupStore((s) => s.group?.members);
  const driverId = useGroupStore((s) => s.group?.driver?.id);
  const heading = useGroupStore((s) => {
    const last = s.driverHeading;
    return last && last.userId === driverId ? last.heading : 0;
  });
  const map = useMapStore((s) => s.map);

  useEffect(() => {
    if (!map) return;

    // The store's copy of the current user has the freshest location
    const visible = [
      ...(members ?? []).filter((m) => m.id !== user?.id),
      ...(user ? [user] : []),
    ].filter((u) => u.location);

    const seen = new Set<string>();
    for (const u of visible) {
      const isCurrent = u.id === user?.id;
      const isDriver = u.id === driverId;
      const look = JSON.stringify([
        isDriver,
        isCurrent,
        u.name,
        u.avatar,
        !!u.isSupporter,
      ]);
      const lngLat: [number, number] = [
        u.location!.longitude,
        u.location!.latitude,
      ];
      let entry = placed.current.get(u.id);
      if (entry?.look === look) {
        entry.marker.setLngLat(lngLat);
      } else {
        entry?.marker.remove();
        const marker = isDriver
          ? createDriverMarker(u, isCurrent)
          : createUserMarker(u, isCurrent);
        entry = { marker: marker.setLngLat(lngLat).addTo(map), look };
        placed.current.set(u.id, entry);
      }
      seen.add(u.id);
    }

    for (const [id, { marker }] of placed.current) {
      if (!seen.has(id)) {
        marker.remove();
        placed.current.delete(id);
      }
    }

    // Alone on the map: keep yourself in view
    if (
      visible.length === 1 &&
      visible[0].id === user?.id &&
      !map
        .getBounds()
        ?.contains([user.location!.longitude, user.location!.latitude])
    ) {
      centerOnLocation(user.location!);
    }
  }, [map, user, members, driverId]);

  // Points the car along the driver's heading. The heading is from north,
  // so it is corrected by how far the map itself is turned.
  useEffect(() => {
    if (!map || !driverId) return;
    const turnCar = () => {
      const car = placed.current.get(driverId)?.marker.getElement();
      const img = car?.querySelector("img");
      if (img) img.style.transform = `rotate(${heading - map.getBearing()}deg)`;
    };
    turnCar();
    map.on("rotate", turnCar);
    return () => {
      map.off("rotate", turnCar);
    };
    // members and user: the car may have just been rebuilt above
  }, [map, driverId, heading, members, user]);

  // Remove all markers on unmount
  useEffect(() => {
    const markers = placed.current;
    return () => {
      markers.forEach(({ marker }) => marker.remove());
      markers.clear();
    };
  }, []);
};

// Create custom DOM element marker for users. Names and avatars come from
// other users, so they are only ever set as text and properties, never parsed
// as HTML.
const createUserMarker = (user: User, isCurrent: boolean): mapboxgl.Marker => {
  const el = document.createElement("div");
  el.className = "user-marker flex flex-col items-center justify-center gap-1";

  const circle = document.createElement("div");
  circle.className = `relative rounded-full overflow-hidden border-2 border-white bg-surface ${
    isCurrent ? "w-12 h-12 shadow-lg" : "w-10 h-10 shadow-md"
  }`;
  const avatar = avatarSrc(user.avatar);
  if (avatar) {
    const img = document.createElement("img");
    img.src = avatar;
    img.alt = `${user.name || "User"}'s avatar`;
    img.className = "w-full h-full object-cover opacity-70";
    circle.appendChild(img);
  } else {
    const ring = document.createElement("div");
    ring.className =
      "absolute inset-[1px] rounded-full border-2 border-gray-500 z-10 pointer-events-none";
    const icon = document.createElement("div");
    icon.className = "w-full h-full flex items-center justify-center";
    icon.appendChild(createPersonIcon());
    circle.append(ring, icon);
  }

  const label = document.createElement("span");
  label.className = "label-sm bg-surface text-gray-900 px-1 shadow-xs rounded";
  label.textContent = isCurrent ? "You" : user.name;

  el.append(withCrown(circle, user), label);
  return new mapboxgl.Marker(el, {
    anchor: "center",
    offset: [0, 12], // Offset downward to center the avatar circle on the location
  });
};

const svgElement = (tag: string, attributes: Record<string, string>) => {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  return el;
};

// Puts a supporter's crown above the avatar or car, without moving it: the
// marker's offset centres that on the user's location
const withCrown = (figure: HTMLElement, user: User) => {
  if (!user.isSupporter) return figure;
  const wrapper = document.createElement("div");
  wrapper.className = "relative";
  const crown = svgElement("svg", {
    role: "img",
    "aria-label": CROWN.label,
    viewBox: CROWN.viewBox,
    fill: CROWN.fill,
    stroke: CROWN.stroke,
    "stroke-width": "1.5",
    "stroke-linejoin": "round",
    class:
      "absolute left-1/2 -top-4 -translate-x-1/2 w-6 h-6 z-10 drop-shadow-sm pointer-events-none",
  });
  const title = svgElement("title", {});
  title.textContent = CROWN.label;
  crown.append(
    title,
    ...CROWN.paths.map((d) => svgElement("path", { d })),
    ...CROWN.jewels.map(([cx, cy]) =>
      svgElement("circle", { cx: `${cx}`, cy: `${cy}`, r: "1.75" }),
    ),
  );
  wrapper.append(figure, crown);
  return wrapper;
};

// A grey outline of a person, shown when a user has no avatar
const createPersonIcon = () => {
  const svg = svgElement("svg", {
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1",
    "aria-hidden": "true",
    class: "w-full h-full text-gray-500",
  });
  svg.append(
    svgElement("path", { d: "M18 20a6 6 0 0 0-12 0" }),
    svgElement("circle", { cx: "12", cy: "10", r: "4" }),
  );
  return svg;
};

// Create custom DOM element marker for driver; useUserMarkers turns the car
const createDriverMarker = (
  driver: User,
  isCurrentUser: boolean,
): mapboxgl.Marker => {
  const el = document.createElement("div");
  el.className =
    "driver-marker flex flex-col items-center justify-center gap-1";

  const carImg = document.createElement("img");
  carImg.src = "/car.svg";
  carImg.style.width = "50px";
  carImg.style.height = "50px";
  carImg.style.transformOrigin = "center";
  carImg.alt = `${driver.name || "Driver"}'s car marker`;

  const nameLabel = document.createElement("span");
  nameLabel.className =
    "label-sm bg-surface text-gray-900 px-1 shadow-xs rounded";
  nameLabel.textContent = isCurrentUser
    ? "You (Driver)"
    : `${driver.name || "Driver"}`;

  el.append(withCrown(carImg, driver), nameLabel);

  return new mapboxgl.Marker(el, {
    anchor: "center",
    offset: [0, 10], // Offset downward to center the car image on the location
  });
};
