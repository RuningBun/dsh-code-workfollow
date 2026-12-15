// Global panel-list icon for the workbench entry. The sidebar owns the row
// button and resolves the label from the registration metadata.
function WorkbenchEntry({size,Icon}){
 return h(Icon,{size:size??16});
}
