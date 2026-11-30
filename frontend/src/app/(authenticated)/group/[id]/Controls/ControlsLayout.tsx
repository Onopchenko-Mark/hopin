// Full width at the top on phones, leaving room for the leave button; a
// column on the left on wider screens
const ControlsLayout = ({ children }: React.PropsWithChildren) => {
  return (
    <div className="absolute top-4 left-4 right-16 z-20 flex flex-col gap-4 items-start md:top-8 md:bottom-8 md:left-12 md:right-auto md:w-[30%] md:min-w-80 md:gap-8">
      {children}
    </div>
  );
};

export default ControlsLayout;
