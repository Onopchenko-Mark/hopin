// Full width at the top on phones, leaving room for the leave button; a
// column on the left on wider screens. Its cards keep their content's
// height, and the map stays usable in the rest of the column. On short wide
// screens the cards keep their full height and the column scrolls instead,
// padded so the scroller does not clip their shadows. fitRoute finds it to
// frame the route below it.
const ControlsLayout = ({ children }: React.PropsWithChildren) => {
  return (
    <div
      data-map-controls=""
      className="absolute top-4 left-4 right-16 z-20 flex flex-col gap-3 items-start pointer-events-none *:pointer-events-auto md:top-6 md:bottom-6 md:left-6 md:right-auto md:w-96 short:-ml-2 short:w-[25rem] short:overflow-y-auto short:overscroll-contain short:px-2 short:pb-2"
    >
      {children}
    </div>
  );
};

export default ControlsLayout;
