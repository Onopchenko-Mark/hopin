"use client";

import {
  useState,
  useEffect,
  useRef,
  useMemo,
  useImperativeHandle,
  useId,
  forwardRef,
} from "react";
import debounce from "../../utils/debounce";
import { fetchMapboxPlaces, PlaceFeature } from "@/lib/apis/placesAPI";
import Input from "./Input";
import { Place } from "@/types/location";
import { clearRoute } from "@/stores/MapStore";
import { useUserStore } from "@/stores/UserStore";

type AutocompleteInputProps = {
  placeholder: string;
  onSelect: (result: Place) => void;
  // Called when the user changes the text, not when a pick or reset sets it
  onEdit?: () => void;
};

export type LocationInputRef = {
  reset: () => void;
  focus: () => void;
};

const LocationInput = forwardRef<LocationInputRef, AutocompleteInputProps>(
  ({ placeholder, onSelect, onEdit }, ref) => {
    const [query, setQuery] = useState("");
    const [results, setResults] = useState<PlaceFeature[]>([]);
    const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
    const isSelectionInProgress = useRef(false);
    // Bumped to drop answers to searches that are no longer wanted
    const latestSearch = useRef(0);
    const wrapper = useRef<HTMLDivElement>(null);
    const listId = useId();
    const open = results.length > 0;

    // Expose reset function to parent component
    useImperativeHandle(ref, () => ({
      reset: () => {
        setQuery("");
        closeResults();
        isSelectionInProgress.current = false;
        clearRoute("user"); // Clear user route when resetting
      },
      focus: () => wrapper.current?.querySelector("input")?.focus(),
    }));

    const debouncedFetchSuggestions = useMemo(
      () =>
        debounce(async (searchQuery: string) => {
          const search = ++latestSearch.current;
          setHighlightedIndex(-1);
          if (!searchQuery) {
            setResults([]);
            return;
          }

          try {
            // Without a bias, a street name matches towns anywhere first
            const data = await fetchMapboxPlaces(
              searchQuery,
              useUserStore.getState().user?.location,
            );
            // A slower, older search must not replace a newer one's results
            if (search === latestSearch.current) setResults(data.features);
          } catch (error) {
            console.error("Error fetching places:", error);
            if (search === latestSearch.current) setResults([]);
          }
        }, 300),
      [],
    );

    // Drops a search still waiting out the debounce, and the answer to one
    // in flight, so neither reopens the list
    const closeResults = () => {
      debouncedFetchSuggestions.cancel();
      latestSearch.current++;
      setResults([]);
      setHighlightedIndex(-1);
    };
    useEffect(
      () => debouncedFetchSuggestions.cancel,
      [debouncedFetchSuggestions],
    );

    useEffect(() => {
      if (isSelectionInProgress.current) {
        isSelectionInProgress.current = false;
        return;
      }
      debouncedFetchSuggestions(query);
    }, [query, debouncedFetchSuggestions]);

    // Focus stays in the input, so the browser does not scroll the list to
    // the active option; keep it in view while the arrow keys move it
    useEffect(() => {
      if (highlightedIndex < 0) return;
      document
        .getElementById(`${listId}-${highlightedIndex}`)
        ?.scrollIntoView?.({ block: "nearest" });
    }, [highlightedIndex, listId]);

    const handleSelect = (place: PlaceFeature) => {
      // The query effect clears this, and runs only if the query changes
      isSelectionInProgress.current = place.place_name !== query;

      const selectedResult: Place = {
        id: place.id,
        color: "#f28cb1", // Default color
        location: {
          longitude: place.center[0],
          latitude: place.center[1],
        },
        address: place.place_name,
        name: place.text,
      };

      onSelect(selectedResult);
      setQuery(place.place_name);
      closeResults();
    };

    const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setHighlightedIndex((prev) => Math.min(prev + 1, results.length - 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setHighlightedIndex((prev) => Math.max(prev - 1, 0));
      } else if (e.key === "Enter" && highlightedIndex >= 0) {
        handleSelect(results[highlightedIndex]);
      } else if (e.key === "Escape") {
        closeResults();
      }
    };

    return (
      <div ref={wrapper} className="relative w-full">
        <Input
          name="location"
          placeholder={placeholder}
          aria-label={placeholder}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={
            open && highlightedIndex >= 0
              ? `${listId}-${highlightedIndex}`
              : undefined
          }
          autoComplete="off"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            onEdit?.();
          }}
          onKeyDown={handleKeyDown}
          onBlur={closeResults}
        />

        {open && (
          <ul
            id={listId}
            role="listbox"
            // Keeps focus in the input, so the list stays open until a
            // click lands, however long the press, or its scrollbar is used
            onMouseDown={(e) => e.preventDefault()}
            // Above the phone's member sheet (z-20), which shares this
            // stacking context
            className="absolute z-30 bg-surface border border-gray-300 rounded-md shadow-lg w-full mt-1 max-h-48 overflow-y-auto"
          >
            {results.map((place, index) => (
              <li
                key={place.id}
                id={`${listId}-${index}`}
                role="option"
                aria-selected={highlightedIndex === index}
                onClick={() => handleSelect(place)}
                className={`px-4 py-2 cursor-pointer text-sm ${
                  highlightedIndex === index
                    ? "bg-gray-200"
                    : "hover:bg-gray-100"
                }`}
              >
                {place.place_name}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  },
);

LocationInput.displayName = "LocationInput";

export default LocationInput;
