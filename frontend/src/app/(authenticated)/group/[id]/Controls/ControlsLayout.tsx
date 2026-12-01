// Full width at the top on phones, leaving room for the leave button; a
// column on the left on wider screens. Its cards keep their content's
// height, and the map stays usable in the rest of the column.
const ControlsLayout = ({ children }: React.PropsWithChildren) => {
  return (
    <div className="absolute top-4 left-4 right-16 z-20 flex flex-col gap-3 items-start pointer-events-none *:pointer-events-auto md:top-6 md:bottom-6 md:left-6 md:right-auto md:w-96">
      {children}
    </div>
  );
};

export default ControlsLayout;
